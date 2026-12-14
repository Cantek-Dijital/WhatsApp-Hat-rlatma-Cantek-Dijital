import { Client } from 'pg';
import { prisma } from '@/lib/prisma';
import { serverConfig } from '@/server/config';
import { refreshLicence, registerIkasWebhooks } from '@/server/merchant/onboarding';
import { captureMerchantCarts, isCaptureDue } from '@/server/recovery/capture';
import { retryUnsyncedOptOuts } from '@/server/recovery/opt-out';
import { anonymizeOldCarts } from '@/server/recovery/retention';
import { sendDueMessages, type SendDeps, type SendResult } from '@/server/recovery/send';
import { loadFlowSettings } from '@/server/recovery/settings';
import type { IkasGateway } from '@/server/ikas/gateway';

export const TICK_LOCK_KEY = 727001;
const LICENCE_MAX_AGE_MS = 6 * 3_600_000;
const LICENCE_RETRY_MS = 3_600_000;
const WEBHOOK_RETRY_MS = 15 * 60_000;
const RETENTION_KEY = 'retention:lastRun';

export type TickDeps = SendDeps & { now(): Date };
export type TickResult = { locked: boolean; merchants: number; captureErrors: number; send: SendResult | null; anonymized: number };

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : 'unknown error';
}

async function processMerchant(
  merchant: {
    id: string;
    licenceActive: boolean;
    licenceCheckedAt: Date | null;
    lastCaptureAt: Date | null;
    webhooksRegisteredAt: Date | null;
  },
  deps: TickDeps,
  now: Date,
): Promise<boolean> {
  let gwPromise: Promise<IkasGateway> | null = null;
  const gateway = () => (gwPromise ??= deps.gatewayFor(merchant.id));

  // Capture uses the last known licence state; a failed or throttled refresh must never block capture or the opt-out retry.
  let licenceActive = merchant.licenceActive;
  let hadError = false;
  const stale = !merchant.licenceCheckedAt || now.getTime() - merchant.licenceCheckedAt.getTime() > LICENCE_MAX_AGE_MS;
  if (stale) {
    // A failing refresh leaves licenceCheckedAt stale, so attempts get their own timestamp: at most one per hour.
    const key = `licence-refresh:${merchant.id}`;
    const attempt = await prisma.jobState.findUnique({ where: { key } });
    const refreshDue = !attempt || now.getTime() - new Date(attempt.value).getTime() >= LICENCE_RETRY_MS;
    if (refreshDue) {
      try {
        licenceActive = await refreshLicence(merchant.id, await gateway());
      } catch (error) {
        hadError = true;
        console.error(`[tick] merchant ${merchant.id} licence refresh failed:`, describeError(error));
      } finally {
        const value = now.toISOString();
        await prisma.jobState.upsert({ where: { key }, create: { key, value }, update: { value } });
      }
    }
  }

  // A failed registration at install time would leave reminders running after orders; retry it here, never blocking capture.
  if (!merchant.webhooksRegisteredAt && !(await registerWebhooksThrottled(merchant.id, now, gateway))) {
    hadError = true;
  }

  if (isCaptureDue(merchant.lastCaptureAt, now, serverConfig.captureIntervalMinutes)) {
    const { enabled } = await loadFlowSettings(merchant.id);
    if (licenceActive && enabled) await captureMerchantCarts(merchant.id, await gateway(), now);
  }

  await retryOptOutsThrottled(merchant.id, now, gateway);
  return hadError;
}

/** Retries the ikas webhook registration at most every 15 minutes. False only when an attempt was made and failed. */
async function registerWebhooksThrottled(merchantId: string, now: Date, gateway: () => Promise<IkasGateway>): Promise<boolean> {
  const key = `webhook-register:${merchantId}`;
  const attempt = await prisma.jobState.findUnique({ where: { key } });
  if (attempt && now.getTime() - new Date(attempt.value).getTime() < WEBHOOK_RETRY_MS) return true;
  try {
    await registerIkasWebhooks(merchantId, await gateway(), now);
    return true;
  } catch (error) {
    console.error(`[tick] merchant ${merchantId} webhook registration failed:`, describeError(error));
    return false;
  } finally {
    const value = now.toISOString();
    await prisma.jobState.upsert({ where: { key }, create: { key, value }, update: { value } });
  }
}

/** Retries unsynced opt-outs at most once per capture interval, and only creates a gateway when there is something to retry. */
async function retryOptOutsThrottled(merchantId: string, now: Date, gateway: () => Promise<IkasGateway>): Promise<void> {
  if ((await prisma.optOut.count({ where: { merchantId, syncedToIkas: false } })) === 0) return;

  const key = `optout-retry:${merchantId}`;
  const state = await prisma.jobState.findUnique({ where: { key } });
  const lastRun = state ? new Date(state.value) : null;
  if (lastRun && !isCaptureDue(lastRun, now, serverConfig.captureIntervalMinutes)) return;

  try {
    await retryUnsyncedOptOuts(merchantId, await gateway());
  } finally {
    const value = now.toISOString();
    await prisma.jobState.upsert({ where: { key }, create: { key, value }, update: { value } });
  }
}

async function runRetentionOncePerDay(now: Date): Promise<number> {
  const today = now.toISOString().slice(0, 10);
  const state = await prisma.jobState.findUnique({ where: { key: RETENTION_KEY } });
  if (state?.value === today) return 0;
  const anonymized = await anonymizeOldCarts(now);
  await prisma.jobState.upsert({
    where: { key: RETENTION_KEY },
    create: { key: RETENTION_KEY, value: today },
    update: { value: today },
  });
  return anonymized;
}

async function runLocked(deps: TickDeps): Promise<Omit<TickResult, 'locked'>> {
  const now = deps.now();
  const merchants = await prisma.merchant.findMany({ where: { uninstalledAt: null }, orderBy: { createdAt: 'asc' } });

  let captureErrors = 0;
  for (const merchant of merchants) {
    try {
      if (await processMerchant(merchant, deps, now)) captureErrors++;
    } catch (error) {
      captureErrors++;
      console.error(`[tick] merchant ${merchant.id} failed:`, describeError(error));
    }
  }

  const send = await sendDueMessages(deps, now);
  const anonymized = await runRetentionOncePerDay(now);
  return { merchants: merchants.length, captureErrors, send, anonymized };
}

/**
 * One cron tick. A session-level Postgres advisory lock on a dedicated connection keeps two ticks from overlapping;
 * if another tick holds it, this one does nothing.
 */
export async function runTick(deps: TickDeps): Promise<TickResult> {
  const lockClient = new Client({ connectionString: process.env.DATABASE_URL, keepAlive: true });
  lockClient.on('error', (error) => console.error('[tick] lock connection error:', describeError(error)));
  await lockClient.connect();
  try {
    const { rows } = await lockClient.query<{ locked: boolean }>('SELECT pg_try_advisory_lock($1::bigint) AS locked', [TICK_LOCK_KEY]);
    if (!rows[0]?.locked) return { locked: false, merchants: 0, captureErrors: 0, send: null, anonymized: 0 };
    try {
      return { locked: true, ...(await runLocked(deps)) };
    } finally {
      await lockClient.query('SELECT pg_advisory_unlock($1::bigint)', [TICK_LOCK_KEY]).catch((error) => {
        console.error('[tick] advisory unlock failed:', describeError(error));
      });
    }
  } finally {
    await lockClient.end().catch(() => undefined);
  }
}
