import { randomInt } from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { serverConfig } from '@/server/config';
import type { IkasGateway } from '../ikas/gateway';
import { canReceiveDiscount } from './eligibility';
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

export async function ensureDiscountCoupon(args: {
  merchantId: string;
  customerId: string;
  settings: FlowSettingsData;
  gw: IkasGateway;
  now: Date;
}): Promise<{ code: string; validUntil: Date } | null> {
  const { merchantId, customerId, settings, gw, now } = args;
  const { discount } = settings;

  const lastGrant = await prisma.discountGrant.findFirst({
    where: { merchantId, customerId },
    orderBy: { createdAt: 'desc' },
  });
  if (!canReceiveDiscount(lastGrant?.createdAt ?? null, now, serverConfig.discountCooldownDays)) return null;

  const hash = campaignConfigHash(discount);
  const flow = await prisma.flowSettings.findUnique({ where: { merchantId } });
  let campaignId = flow?.campaignId ?? null;
  if (!campaignId || flow?.campaignConfigHash !== hash) {
    campaignId = await gw.createDiscountCampaign({
      title: `WhatsApp Sepet Hatırlatma ${discount.type === 'RATIO' ? `%${discount.value}` : discount.value} (${now.toISOString().slice(0, 10)})`,
      type: discount.type,
      value: discount.value,
      minCartTotal: discount.minCartTotal,
      validityHours: discount.validityHours,
    });
    await prisma.flowSettings.updateMany({ where: { merchantId }, data: { campaignId, campaignConfigHash: hash } });
  }

  const code = generateCouponCode();
  await gw.addCustomerCoupon({ campaignId, code, customerId });
  await prisma.discountGrant.create({ data: { merchantId, customerId, couponCode: code, createdAt: now } });
  return { code, validUntil: new Date(now.getTime() + discount.validityHours * 3_600_000) };
}
