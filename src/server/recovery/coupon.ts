import { randomInt } from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { serverConfig } from '@/server/config';
import type { IkasGateway } from '../ikas/gateway';
import type { FlowSettingsData } from './settings';

// No I, O, 0, 1: easy to misread when typed by hand.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;

/** `random` returns a float in [0, 1); defaults to a cryptographic source. */
export function generateCouponCode(random?: () => number): string {
  let suffix = '';
  for (let i = 0; i < CODE_LENGTH; i++) {
    const index = random ? Math.floor(random() * CODE_ALPHABET.length) : randomInt(CODE_ALPHABET.length);
    suffix += CODE_ALPHABET[index];
  }
  return `WA-${suffix}`;
}

/** Everything that defines the ikas campaign; a change means a new campaign. */
export function campaignConfigHash(discount: FlowSettingsData['discount']): string {
  return `${discount.type}|${discount.value}|${discount.minCartTotal ?? ''}|${discount.validityHours}`;
}

const DAY_MS = 86_400_000;

export type CouponGrant = {
  id: string;
  couponCode: string;
  couponAddedAt: Date | null;
  discountLabel: string;
  validUntil: Date;
};

/**
 * Step 1 of issuing a code: one DB transaction, serialized per customer, so concurrent runs can never create two
 * codes for the same customer. Returns the existing grant on a retry of the same message, null inside the cooldown.
 * Nothing is sent to ikas here.
 */
export async function issueCouponGrant(args: {
  merchantId: string;
  customerId: string;
  scheduledMessageId: string;
  discountLabel: string;
  settings: FlowSettingsData;
  now: Date;
}): Promise<CouponGrant | null> {
  const { merchantId, customerId, scheduledMessageId, discountLabel, settings, now } = args;
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${merchantId}::text || ':' || ${customerId}::text))`;

    const own = await tx.discountGrant.findUnique({ where: { scheduledMessageId } });
    if (own) return own;

    const recent = await tx.discountGrant.findFirst({
      where: {
        merchantId,
        customerId,
        createdAt: { gt: new Date(now.getTime() - serverConfig.discountCooldownDays * DAY_MS) },
      },
    });
    if (recent) return null;

    const grant = await tx.discountGrant.create({
      data: {
        merchantId,
        customerId,
        couponCode: generateCouponCode(),
        discountLabel,
        validUntil: new Date(now.getTime() + settings.discount.validityHours * 3_600_000),
        scheduledMessageId,
        createdAt: now,
      },
    });
    await tx.scheduledMessage.update({ where: { id: scheduledMessageId }, data: { couponCode: grant.couponCode } });
    return grant;
  });
}

/**
 * Step 2: make sure the campaign exists and the code is registered for the customer in ikas. Idempotent per grant
 * (skipped once couponAddedAt is set). Throws when ikas fails; the caller retries.
 * A failed flowSettings write after createDiscountCampaign leaves an orphan campaign (accepted).
 */
export async function deliverCoupon(args: {
  merchantId: string;
  customerId: string;
  grant: CouponGrant;
  settings: FlowSettingsData;
  gw: IkasGateway;
  now: Date;
}): Promise<void> {
  const { merchantId, customerId, grant, settings, gw, now } = args;
  if (grant.couponAddedAt) return;
  const { discount } = settings;
  const hash = campaignConfigHash(discount);

  const campaignId = await prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${merchantId}::text || ':campaign'))`;
      const flow = await tx.flowSettings.findUnique({ where: { merchantId } });
      if (flow?.campaignId && flow.campaignConfigHash === hash) return flow.campaignId;
      const created = await gw.createDiscountCampaign({
        title: `WhatsApp Sepet Hatırlatma ${discount.type === 'RATIO' ? `%${discount.value}` : discount.value} (${now.toISOString().slice(0, 10)})`,
        type: discount.type,
        value: discount.value,
        minCartTotal: discount.minCartTotal,
        validityHours: discount.validityHours,
      });
      await tx.flowSettings.updateMany({ where: { merchantId }, data: { campaignId: created, campaignConfigHash: hash } });
      return created;
    },
    { timeout: 30_000 },
  );

  await gw.addCustomerCoupon({ campaignId, code: grant.couponCode, customerId });
  await prisma.discountGrant.update({ where: { id: grant.id }, data: { couponAddedAt: now } });
  grant.couponAddedAt = now;
}
