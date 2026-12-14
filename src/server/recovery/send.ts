import { prisma } from '@/lib/prisma';
import { serverConfig } from '@/server/config';
import type { IkasGateway } from '../ikas/gateway';
import { cartUrl } from '../ikas/mappers';
import { MetaApiError, type MetaClient } from '../whatsapp/meta-client';
import { markConnectionError } from '../whatsapp/connection';
import { buildTemplateParams, formatDiscountLabel, type AppTemplateName } from '../whatsapp/templates';
import { ensureDiscountCoupon } from './coupon';
import { loadFlowSettings } from './settings';

export type SendDeps = {
  gatewayFor(merchantId: string): Promise<IkasGateway>;
  metaFor(merchantId: string): Promise<MetaClient | null>;
};
export type SendResult = {
  claimed: number;
  sent: number;
  failed: number;
  cancelled: number;
  skippedOverdue: number;
  retried: number;
};

const STUCK_SENDING_MINUTES = 10;
const OPT_OUT_PAYLOAD = 'OPT_OUT';
const UNKNOWN_OUTCOME = 'send_outcome_unknown';

type Outcome = keyof Omit<SendResult, 'claimed'>;

function monthKey(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit' }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}`;
}

async function claimDueMessages(now: Date, limit: number): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    UPDATE "ScheduledMessage" SET "status" = 'SENDING'::"MessageStatus", "updatedAt" = ${now}
    WHERE "id" IN (
      SELECT "id" FROM "ScheduledMessage"
      WHERE "status" = 'PENDING'::"MessageStatus" AND "sendAt" <= ${now}
      ORDER BY "sendAt"
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING "id"`;
  return rows.map((r) => r.id);
}

export async function sendDueMessages(deps: SendDeps, now: Date, batchSize = 100): Promise<SendResult> {
  const result: SendResult = { claimed: 0, sent: 0, failed: 0, cancelled: 0, skippedOverdue: 0, retried: 0 };

  // A message stuck in SENDING means the process died mid-send: the outcome is unknown, so never resend.
  await prisma.scheduledMessage.updateMany({
    where: { status: 'SENDING', updatedAt: { lt: new Date(now.getTime() - STUCK_SENDING_MINUTES * 60_000) } },
    data: { status: 'FAILED', error: UNKNOWN_OUTCOME },
  });

  const ids = await claimDueMessages(now, batchSize);
  result.claimed = ids.length;
  if (ids.length === 0) return result;

  const messages = await prisma.scheduledMessage.findMany({
    where: { id: { in: ids } },
    include: { recoveryCart: true },
    orderBy: { sendAt: 'asc' },
  });

  const gateways = new Map<string, Promise<IkasGateway>>();
  const gatewayFor = (merchantId: string) => {
    let gw = gateways.get(merchantId);
    if (!gw) {
      gw = deps.gatewayFor(merchantId);
      gateways.set(merchantId, gw);
    }
    return gw;
  };
  const metas = new Map<string, Promise<MetaClient | null>>();
  const metaFor = (merchantId: string) => {
    let meta = metas.get(merchantId);
    if (!meta) {
      meta = deps.metaFor(merchantId);
      metas.set(merchantId, meta);
    }
    return meta;
  };

  type Message = (typeof messages)[number];

  const finish = async (message: Message, outcome: Outcome, data: { status: 'FAILED' | 'CANCELLED' | 'SKIPPED_OVERDUE'; error?: string }) => {
    await prisma.scheduledMessage.update({ where: { id: message.id }, data });
    result[outcome]++;
  };

  const retryOrFail = async (message: Message, errorCode: string) => {
    if (message.attempts < serverConfig.maxRetries) {
      const delay = serverConfig.retryDelaysMinutes[message.attempts] ?? 15;
      await prisma.scheduledMessage.update({
        where: { id: message.id },
        data: { status: 'PENDING', sendAt: new Date(now.getTime() + delay * 60_000), attempts: message.attempts + 1 },
      });
      result.retried++;
      return;
    }
    await finish(message, 'failed', { status: 'FAILED', error: errorCode });
  };

  const processMessage = async (message: Message) => {
    const { merchantId, recoveryCart: cart } = message;

    if (message.sendAt.getTime() < now.getTime() - serverConfig.overdueMinutes * 60_000) {
      return finish(message, 'skippedOverdue', { status: 'SKIPPED_OVERDUE' });
    }

    const [merchant, flow] = await Promise.all([
      prisma.merchant.findUnique({ where: { id: merchantId } }),
      loadFlowSettings(merchantId),
    ]);
    const step = flow.data.steps[message.stepIndex];
    const optedOut = cart.phone
      ? (await prisma.optOut.findUnique({ where: { merchantId_phone: { merchantId, phone: cart.phone } } })) !== null
      : false;
    if (
      !merchant ||
      merchant.uninstalledAt ||
      !merchant.licenceActive ||
      !flow.enabled ||
      !step ||
      cart.status !== 'TRACKING' ||
      !cart.phone ||
      !cart.customerId ||
      optedOut
    ) {
      return finish(message, 'cancelled', { status: 'CANCELLED' });
    }
    const timeZone = merchant.timezone || serverConfig.timezoneDefault;

    // Consent can be withdrawn at any time; ikas is the source of truth.
    let gw: IkasGateway;
    try {
      gw = await gatewayFor(merchantId);
      const customer = await gw.getCustomer(cart.customerId);
      if (!customer || customer.smsSubscriptionStatus !== 'SUBSCRIBED') {
        await prisma.recoveryCart.update({ where: { id: cart.id }, data: { status: 'SKIPPED', skipReason: 'NO_CONSENT' } });
        return finish(message, 'cancelled', { status: 'CANCELLED' });
      }
    } catch {
      return retryOrFail(message, 'ikas_unavailable');
    }

    const meta = await metaFor(merchantId);
    if (!meta) return finish(message, 'cancelled', { status: 'CANCELLED', error: 'whatsapp_not_connected' });

    let templateName: AppTemplateName = step.templateName;
    let coupon: { code: string; validUntil: Date } | null = null;
    if (step.withDiscount && flow.data.discountEnabled) {
      try {
        if (message.couponCode) {
          // Retry of the same message: reuse the code issued earlier (the 30-day cooldown would refuse a second one).
          const grant = await prisma.discountGrant.findFirst({ where: { merchantId, couponCode: message.couponCode } });
          const issuedAt = grant?.createdAt ?? now;
          coupon = {
            code: message.couponCode,
            validUntil: new Date(issuedAt.getTime() + flow.data.discount.validityHours * 3_600_000),
          };
        } else {
          coupon = await ensureDiscountCoupon({ merchantId, customerId: cart.customerId, settings: flow.data, gw, now });
          if (coupon) {
            await prisma.scheduledMessage.update({ where: { id: message.id }, data: { couponCode: coupon.code } });
          }
        }
      } catch {
        return retryOrFail(message, 'discount_failed');
      }
    }
    if (coupon) templateName = 'sepet_indirim';
    else if (templateName === 'sepet_indirim') templateName = 'sepet_hatirlatma_2';

    let bodyParams: string[];
    try {
      bodyParams = buildTemplateParams(
        templateName,
        {
          firstName: cart.customerFirstName,
          storeName: merchant.storeName,
          productSummary: cart.productSummary ?? '',
          cartUrl: cartUrl(merchant.storefrontUrl, merchant.storeName),
          ...(coupon
            ? {
                discountLabel: formatDiscountLabel(flow.data.discount.type, flow.data.discount.value, cart.currencyCode),
                couponCode: coupon.code,
                validUntil: coupon.validUntil,
              }
            : {}),
        },
        timeZone,
      );
    } catch {
      return finish(message, 'failed', { status: 'FAILED', error: 'template_params' });
    }

    let messageId: string;
    try {
      ({ messageId } = await meta.sendTemplate({
        to: cart.phone,
        name: templateName,
        language: 'tr',
        bodyParams,
        optOutPayload: OPT_OUT_PAYLOAD,
      }));
    } catch (error) {
      if (error instanceof MetaApiError) {
        if (error.isAuthError) {
          await finish(message, 'failed', { status: 'FAILED', error: `meta:${error.code ?? error.httpStatus}` });
          await markConnectionError(merchantId, 'Meta erişim anahtarı reddedildi; bağlantıyı yeniden doğrulayın');
          return;
        }
        // No HTTP response: the message may or may not have been delivered. Never retry.
        if (error.httpStatus === null) return finish(message, 'failed', { status: 'FAILED', error: UNKNOWN_OUTCOME });
        const code = `meta:${error.code ?? error.httpStatus}`;
        if (error.isTransient) return retryOrFail(message, code);
        return finish(message, 'failed', { status: 'FAILED', error: code });
      }
      return finish(message, 'failed', { status: 'FAILED', error: UNKNOWN_OUTCOME });
    }

    await prisma.$transaction([
      prisma.scheduledMessage.update({
        where: { id: message.id },
        data: {
          status: 'SENT',
          metaMessageId: messageId,
          sentAt: now,
          templateName,
          couponCode: coupon?.code ?? null,
          error: null,
        },
      }),
      prisma.recoveryCart.updateMany({
        where: { id: cart.id, stepsSent: { lt: message.stepIndex + 1 } },
        data: { stepsSent: message.stepIndex + 1 },
      }),
      ...(coupon ? [prisma.recoveryCart.update({ where: { id: cart.id }, data: { couponCode: coupon.code } })] : []),
      prisma.usageCounter.upsert({
        where: { merchantId_month: { merchantId, month: monthKey(now, timeZone) } },
        create: { merchantId, month: monthKey(now, timeZone), messagesSent: 1 },
        update: { messagesSent: { increment: 1 } },
      }),
    ]);
    result.sent++;
  };

  for (const message of messages) {
    try {
      await processMessage(message);
    } catch {
      // One message must never stop the others; its state is unknown, so do not resend.
      await prisma.scheduledMessage
        .update({ where: { id: message.id }, data: { status: 'FAILED', error: 'internal_error' } })
        .catch(() => undefined);
      result.failed++;
    }
  }
  return result;
}
