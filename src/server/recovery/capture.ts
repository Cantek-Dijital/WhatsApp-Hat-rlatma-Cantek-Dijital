import { prisma } from '@/lib/prisma';
import { serverConfig } from '@/server/config';
import type { AbandonedCart, IkasGateway } from '../ikas/gateway';
import { buildProductSummary } from '../ikas/mappers';
import { evaluateEligibility, type CustomerSnapshot } from './eligibility';
import { computeStepSendAt } from './schedule';
import { loadFlowSettings, type FlowSettingsData } from './settings';

export type CaptureResult = {
  scanned: number;
  tracked: number;
  skipped: number;
  rescheduled: number;
  cancelledRecovered: number;
};

const DAY_MS = 86_400_000;

export function isCaptureDue(lastCaptureAt: Date | null, now: Date, intervalMinutes: number): boolean {
  if (!lastCaptureAt) return true;
  return now.getTime() - lastCaptureAt.getTime() >= intervalMinutes * 60_000;
}

async function fetchAllCarts(gw: IkasGateway, since: Date): Promise<AbandonedCart[]> {
  const all: AbandonedCart[] = [];
  for (let page = 1; ; page++) {
    const { carts, hasNext } = await gw.listAbandonedCarts({ since, page, limit: serverConfig.ikasPageSize });
    all.push(...carts);
    if (!hasNext) return all;
  }
}

export async function captureMerchantCarts(merchantId: string, gw: IkasGateway, now: Date): Promise<CaptureResult> {
  const merchant = await prisma.merchant.findUnique({ where: { id: merchantId } });
  if (!merchant) throw new Error(`Merchant not found: ${merchantId}`);
  const timeZone = merchant.timezone || serverConfig.timezoneDefault;
  const { data: settings } = await loadFlowSettings(merchantId);

  const optedOut = new Set(
    (await prisma.optOut.findMany({ where: { merchantId }, select: { phone: true } })).map((o) => o.phone),
  );
  const customerCache = new Map<string, CustomerSnapshot | null>();
  const getCustomer = async (id: string) => {
    if (!customerCache.has(id)) customerCache.set(id, await gw.getCustomer(id));
    return customerCache.get(id) ?? null;
  };

  const since = new Date(now.getTime() - serverConfig.lookbackDays * DAY_MS);
  const carts = (await fetchAllCarts(gw, since)).sort(
    (a, b) => a.lastActivityDate.getTime() - b.lastActivityDate.getTime(),
  );

  const result: CaptureResult = { scanned: carts.length, tracked: 0, skipped: 0, rescheduled: 0, cancelledRecovered: 0 };
  const seen = new Set<string>();

  for (const cart of carts) {
    seen.add(cart.id);
    const existing = await prisma.recoveryCart.findUnique({
      where: { merchantId_cartId: { merchantId, cartId: cart.id } },
    });

    if (existing) {
      if (existing.status !== 'TRACKING') continue;
      if (existing.lastActivityDate.getTime() === cart.lastActivityDate.getTime()) continue;
      await reschedule(existing.id, merchantId, cart.lastActivityDate, settings, timeZone);
      result.rescheduled++;
      continue;
    }

    const customer = cart.customerId ? await getCustomer(cart.customerId) : null;
    const eligibility = evaluateEligibility({
      customerId: cart.customerId,
      customer,
      cartTotal: cart.totalPrice,
      settings,
      isOptedOut: (phone) => optedOut.has(phone),
    });

    const base = {
      merchantId,
      cartId: cart.id,
      customerId: cart.customerId,
      totalPrice: cart.totalPrice,
      currencyCode: cart.currencyCode,
      lastActivityDate: cart.lastActivityDate,
    };

    if (!eligibility.ok) {
      await prisma.recoveryCart.create({ data: { ...base, status: 'SKIPPED', skipReason: eligibility.reason } });
      result.skipped++;
      continue;
    }

    const isTracked = await prisma.$transaction(async (tx) => {
      const previous = await tx.recoveryCart.findMany({
        where: { merchantId, customerId: cart.customerId, status: 'TRACKING' },
      });
      const older = previous.filter((c) => c.lastActivityDate.getTime() <= cart.lastActivityDate.getTime());
      if (older.length < previous.length) {
        // A newer cart of this customer is already tracked: keep it, store this one without messages.
        await tx.recoveryCart.create({ data: { ...base, status: 'SUPERSEDED' } });
        return false;
      }
      let stepsSent = 0;
      for (const old of older) {
        stepsSent = Math.max(stepsSent, old.stepsSent);
        const handled = await tx.scheduledMessage.aggregate({
          where: { recoveryCartId: old.id, status: { in: ['SENT', 'SENDING', 'DELIVERED', 'READ'] } },
          _max: { stepIndex: true },
        });
        if (handled._max.stepIndex !== null) stepsSent = Math.max(stepsSent, handled._max.stepIndex + 1);
        await tx.scheduledMessage.updateMany({
          where: { recoveryCartId: old.id, status: 'PENDING' },
          data: { status: 'CANCELLED' },
        });
        await tx.recoveryCart.update({ where: { id: old.id }, data: { status: 'SUPERSEDED' } });
      }
      const created = await tx.recoveryCart.create({
        data: {
          ...base,
          phone: eligibility.phone,
          customerFirstName: customer?.firstName ?? null,
          productSummary: buildProductSummary(cart.itemNames, cart.itemCount),
          status: 'TRACKING',
          stepsSent,
        },
      });
      const rows = settings.steps
        .map((step, stepIndex) => ({ step, stepIndex }))
        .filter(({ stepIndex }) => stepIndex >= stepsSent)
        .map(({ step, stepIndex }) => ({
          recoveryCartId: created.id,
          merchantId,
          stepIndex,
          status: 'PENDING' as const,
          sendAt: computeStepSendAt(cart.lastActivityDate, step, settings.quietHours, timeZone),
        }));
      if (rows.length > 0) await tx.scheduledMessage.createMany({ data: rows });
      return true;
    });
    if (isTracked) result.tracked++;
    else result.skipped++;
  }

  result.cancelledRecovered = await markRecovered(merchantId, gw, seen, now);
  await expireStale(merchantId, now);
  await prisma.merchant.update({ where: { id: merchantId }, data: { lastCaptureAt: now } });
  return result;
}

async function reschedule(
  recoveryCartId: string,
  merchantId: string,
  lastActivityDate: Date,
  settings: FlowSettingsData,
  timeZone: string,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.recoveryCart.update({ where: { id: recoveryCartId }, data: { lastActivityDate } });
    const pending = await tx.scheduledMessage.findMany({ where: { recoveryCartId, merchantId, status: 'PENDING' } });
    for (const message of pending) {
      const step = settings.steps[message.stepIndex];
      if (!step) {
        await tx.scheduledMessage.update({ where: { id: message.id }, data: { status: 'CANCELLED' } });
        continue;
      }
      const sendAt = computeStepSendAt(lastActivityDate, step, settings.quietHours, timeZone);
      await tx.scheduledMessage.update({ where: { id: message.id }, data: { sendAt } });
    }
  });
}

async function markRecovered(merchantId: string, gw: IkasGateway, seen: Set<string>, now: Date): Promise<number> {
  const tracking = await prisma.recoveryCart.findMany({
    where: { merchantId, status: 'TRACKING' },
    select: { id: true, cartId: true },
  });
  const missing = tracking.filter((c) => !seen.has(c.cartId));
  if (missing.length === 0) return 0;

  const recovered = new Set(await gw.listRecoveredCartIds(missing.map((c) => c.cartId)));
  let count = 0;
  for (const cart of missing) {
    if (!recovered.has(cart.cartId)) continue;
    await prisma.$transaction([
      prisma.scheduledMessage.updateMany({
        where: { recoveryCartId: cart.id, status: 'PENDING' },
        data: { status: 'CANCELLED' },
      }),
      prisma.recoveryCart.update({ where: { id: cart.id }, data: { status: 'RECOVERED', recoveredAt: now } }),
    ]);
    count++;
  }
  return count;
}

async function expireStale(merchantId: string, now: Date): Promise<void> {
  await prisma.recoveryCart.updateMany({
    where: {
      merchantId,
      status: 'TRACKING',
      lastActivityDate: { lt: new Date(now.getTime() - serverConfig.lookbackDays * DAY_MS) },
      messages: { none: { status: { in: ['PENDING', 'SENDING'] } } },
    },
    data: { status: 'EXPIRED' },
  });
}
