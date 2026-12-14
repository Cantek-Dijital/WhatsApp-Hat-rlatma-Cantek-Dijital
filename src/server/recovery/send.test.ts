import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@/lib/prisma';
import { resetDb } from '../../../test/reset-db';
import type { IkasGateway } from '../ikas/gateway';
import type { MetaClient } from '../whatsapp/meta-client';
import { MetaApiError } from '../whatsapp/meta-client';
import type { CustomerSnapshot } from './eligibility';
import { DEFAULT_FLOW_SETTINGS, type FlowSettingsData } from './settings';
import { generateCouponCode } from './coupon';
import { sendDueMessages, type SendDeps } from './send';
import { buildTemplateParams } from '../whatsapp/templates';

vi.mock('../whatsapp/templates', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../whatsapp/templates')>();
  return { ...actual, buildTemplateParams: vi.fn(actual.buildTemplateParams) };
});

const MERCHANT = 'm1';
const NOW = new Date('2026-12-14T12:00:00Z');
const PHONE = '+905321234567';

type Sent = { to: string; name: string; bodyParams: string[]; optOutPayload: string | null };

const goodCustomer = (id = 'c1'): CustomerSnapshot => ({
  id,
  firstName: 'Ayşe',
  phone: '05321234567',
  smsSubscriptionStatus: 'SUBSCRIBED',
});

function fakes(opts: { customers?: Record<string, CustomerSnapshot | null>; sendError?: () => unknown } = {}) {
  const customers = opts.customers ?? { c1: goodCustomer(), c2: goodCustomer('c2') };
  const sent: Sent[] = [];
  let campaignSeq = 0;
  const gw = {
    getCustomer: vi.fn(async (id: string) => customers[id] ?? null),
    createDiscountCampaign: vi.fn(async () => `camp${++campaignSeq}`),
    addCustomerCoupon: vi.fn(async () => undefined),
  };
  const meta = {
    sendTemplate: vi.fn(async (args: Sent & { language: string }) => {
      const err = opts.sendError?.();
      if (err) throw err;
      sent.push(args);
      return { messageId: `wamid.${sent.length}` };
    }),
  };
  const deps: SendDeps = {
    gatewayFor: async () => gw as unknown as IkasGateway,
    metaFor: async () => meta as unknown as MetaClient,
  };
  return { gw, meta, deps, sent };
}

async function seedCart(over: { cartId?: string; customerId?: string; phone?: string; status?: 'TRACKING' | 'RECOVERED' } = {}) {
  return prisma.recoveryCart.create({
    data: {
      merchantId: MERCHANT,
      cartId: over.cartId ?? 'chk1',
      customerId: over.customerId ?? 'c1',
      phone: over.phone ?? PHONE,
      customerFirstName: 'Ayşe',
      totalPrice: 250,
      currencyCode: 'TRY',
      productSummary: 'Kazak ve 1 ürün daha',
      lastActivityDate: new Date('2026-12-14T09:00:00Z'),
      status: over.status ?? 'TRACKING',
    },
  });
}

async function seedMessage(
  recoveryCartId: string,
  over: { stepIndex?: number; sendAt?: Date; status?: 'PENDING' | 'SENDING'; updatedAt?: Date; couponCode?: string; attempts?: number } = {},
) {
  const row = await prisma.scheduledMessage.create({
    data: {
      recoveryCartId,
      merchantId: MERCHANT,
      stepIndex: over.stepIndex ?? 0,
      sendAt: over.sendAt ?? new Date('2026-12-14T11:59:00Z'),
      status: over.status ?? 'PENDING',
      couponCode: over.couponCode,
      attempts: over.attempts ?? 0,
    },
  });
  if (over.updatedAt) {
    await prisma.$executeRaw`UPDATE "ScheduledMessage" SET "updatedAt" = ${over.updatedAt} WHERE id = ${row.id}`;
  }
  return row;
}

async function saveSettings(over: { enabled?: boolean; data?: FlowSettingsData; campaignId?: string; campaignConfigHash?: string } = {}) {
  await prisma.flowSettings.upsert({
    where: { merchantId: MERCHANT },
    create: {
      merchantId: MERCHANT,
      enabled: over.enabled ?? true,
      settingsJson: over.data ?? DEFAULT_FLOW_SETTINGS,
      campaignId: over.campaignId,
      campaignConfigHash: over.campaignConfigHash,
    },
    update: {
      enabled: over.enabled ?? true,
      settingsJson: over.data ?? DEFAULT_FLOW_SETTINGS,
      campaignId: over.campaignId,
      campaignConfigHash: over.campaignConfigHash,
    },
  });
}

const msg = (id: string) => prisma.scheduledMessage.findUniqueOrThrow({ where: { id } });

beforeEach(async () => {
  await resetDb();
  await prisma.merchant.create({
    data: { id: MERCHANT, authorizedAppId: 'app1', storeName: 'Test', storefrontUrl: 'https://shop.example.com', licenceActive: true },
  });
  await saveSettings();
});

describe('generateCouponCode', () => {
  it('matches the pattern and never uses ambiguous characters', () => {
    for (let i = 0; i < 1000; i++) {
      const code = generateCouponCode();
      expect(code).toMatch(/^WA-[A-HJ-NP-Z2-9]{6}$/);
      expect(code.slice(3)).not.toMatch(/[IO01]/);
    }
  });
});

describe('sendDueMessages', () => {
  it('sends a due message, records the meta id and increments usage', async () => {
    const f = fakes();
    const cart = await seedCart();
    const m = await seedMessage(cart.id);
    const res = await sendDueMessages(f.deps, NOW);
    expect(res).toMatchObject({ claimed: 1, sent: 1, failed: 0, cancelled: 0 });
    expect(f.sent).toHaveLength(1);
    expect(f.sent[0]).toMatchObject({ to: PHONE, name: 'sepet_hatirlatma_1', optOutPayload: 'OPT_OUT' });
    expect(f.sent[0].bodyParams[0]).toBe('Ayşe');
    expect(f.sent[0].bodyParams[3]).toBe('https://shop.example.com/cart');
    expect(await msg(m.id)).toMatchObject({ status: 'SENT', metaMessageId: 'wamid.1', templateName: 'sepet_hatirlatma_1' });
    expect((await prisma.recoveryCart.findUniqueOrThrow({ where: { id: cart.id } })).stepsSent).toBe(1);
    const usage = await prisma.usageCounter.findUniqueOrThrow({ where: { merchantId_month: { merchantId: MERCHANT, month: '2026-12' } } });
    expect(usage.messagesSent).toBe(1);
  });

  it('keeps stepsSent at the maximum when a lower step is sent later', async () => {
    const f = fakes();
    const cart = await seedCart();
    await prisma.recoveryCart.update({ where: { id: cart.id }, data: { stepsSent: 2 } });
    await seedMessage(cart.id, { stepIndex: 0 });
    await sendDueMessages(f.deps, NOW);
    expect((await prisma.recoveryCart.findUniqueOrThrow({ where: { id: cart.id } })).stepsSent).toBe(2);
  });

  it('does not send the same message twice when two runs overlap', async () => {
    const f = fakes();
    const cart = await seedCart();
    await seedMessage(cart.id);
    await Promise.all([sendDueMessages(f.deps, NOW), sendDueMessages(f.deps, NOW)]);
    expect(f.meta.sendTemplate).toHaveBeenCalledTimes(1);
  });

  it('skips a message more than 60 minutes overdue', async () => {
    const f = fakes();
    const cart = await seedCart();
    const m = await seedMessage(cart.id, { sendAt: new Date('2026-12-14T10:30:00Z') });
    const res = await sendDueMessages(f.deps, NOW);
    expect(res.skippedOverdue).toBe(1);
    expect((await msg(m.id)).status).toBe('SKIPPED_OVERDUE');
    expect(f.meta.sendTemplate).not.toHaveBeenCalled();
  });

  it('cancels when the cart was recovered meanwhile', async () => {
    const f = fakes();
    const cart = await seedCart({ status: 'RECOVERED' });
    const m = await seedMessage(cart.id);
    const res = await sendDueMessages(f.deps, NOW);
    expect(res.cancelled).toBe(1);
    expect((await msg(m.id)).status).toBe('CANCELLED');
    expect(f.meta.sendTemplate).not.toHaveBeenCalled();
  });

  it('cancels when the phone opted out', async () => {
    const f = fakes();
    const cart = await seedCart();
    const m = await seedMessage(cart.id);
    await prisma.optOut.create({ data: { merchantId: MERCHANT, phone: PHONE, source: 'TEXT' } });
    await sendDueMessages(f.deps, NOW);
    expect((await msg(m.id)).status).toBe('CANCELLED');
    expect(f.meta.sendTemplate).not.toHaveBeenCalled();
  });

  it('cancels when SMS consent was withdrawn', async () => {
    const f = fakes({ customers: { c1: { ...goodCustomer(), smsSubscriptionStatus: 'NOT_SUBSCRIBED' } } });
    const cart = await seedCart();
    const m = await seedMessage(cart.id);
    await sendDueMessages(f.deps, NOW);
    expect((await msg(m.id)).status).toBe('CANCELLED');
    const rc = await prisma.recoveryCart.findUniqueOrThrow({ where: { id: cart.id } });
    expect(rc).toMatchObject({ status: 'SKIPPED', skipReason: 'NO_CONSENT' });
    expect(f.meta.sendTemplate).not.toHaveBeenCalled();
  });

  it('cancels with whatsapp_not_connected when there is no verified connection', async () => {
    const f = fakes();
    const cart = await seedCart();
    const m = await seedMessage(cart.id);
    await sendDueMessages({ ...f.deps, metaFor: async () => null }, NOW);
    expect(await msg(m.id)).toMatchObject({ status: 'CANCELLED', error: 'whatsapp_not_connected' });
  });

  it('creates one campaign and a customer coupon on the discount step and reuses the campaign for the next customer', async () => {
    const f = fakes();
    const cart1 = await seedCart();
    const cart2 = await seedCart({ cartId: 'chk2', customerId: 'c2' });
    const m1 = await seedMessage(cart1.id, { stepIndex: 2 });
    await seedMessage(cart2.id, { stepIndex: 2 });
    await sendDueMessages(f.deps, NOW);
    expect(f.gw.createDiscountCampaign).toHaveBeenCalledTimes(1);
    expect(f.gw.createDiscountCampaign).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'RATIO', value: 10, minCartTotal: null, validityHours: 48 }),
    );
    expect(f.gw.addCustomerCoupon).toHaveBeenCalledTimes(2);
    expect(f.sent.map((s) => s.name)).toEqual(['sepet_indirim', 'sepet_indirim']);
    const code = (await msg(m1.id)).couponCode;
    expect(code).toMatch(/^WA-/);
    const sentToCart1 = f.sent.find((s) => s.bodyParams[3] === code);
    expect(sentToCart1?.bodyParams[2]).toBe('%10');
    expect(sentToCart1?.bodyParams[4]).toBe('16.12.2026 15:00');
    expect(await prisma.discountGrant.findUniqueOrThrow({ where: { scheduledMessageId: m1.id } })).toMatchObject({
      couponCode: code,
      discountLabel: '%10',
    });
    expect((await prisma.recoveryCart.findUniqueOrThrow({ where: { id: cart1.id } })).couponCode).toBe(code);
    expect(await prisma.discountGrant.count({ where: { couponAddedAt: { not: null } } })).toBe(2);
    const fs = await prisma.flowSettings.findUniqueOrThrow({ where: { merchantId: MERCHANT } });
    expect(fs.campaignId).toBe('camp1');
    expect(fs.campaignConfigHash).toBe('RATIO|10||48');
  });

  it('creates a new campaign when the discount value changes', async () => {
    const f = fakes();
    const cart = await seedCart();
    await seedMessage(cart.id, { stepIndex: 2 });
    await saveSettings({ campaignId: 'old', campaignConfigHash: 'RATIO|5||48' });
    await sendDueMessages(f.deps, NOW);
    expect(f.gw.createDiscountCampaign).toHaveBeenCalledTimes(1);
    expect(f.gw.addCustomerCoupon).toHaveBeenCalledWith(expect.objectContaining({ campaignId: 'camp1' }));
  });

  it('reuses a matching stored campaign', async () => {
    const f = fakes();
    const cart = await seedCart();
    await seedMessage(cart.id, { stepIndex: 2 });
    await saveSettings({ campaignId: 'existing', campaignConfigHash: 'RATIO|10||48' });
    await sendDueMessages(f.deps, NOW);
    expect(f.gw.createDiscountCampaign).not.toHaveBeenCalled();
    expect(f.gw.addCustomerCoupon).toHaveBeenCalledWith(expect.objectContaining({ campaignId: 'existing', customerId: 'c1' }));
  });

  it('falls back to sepet_hatirlatma_2 without a code when the customer got a code within 30 days', async () => {
    const f = fakes();
    const cart = await seedCart();
    const m = await seedMessage(cart.id, { stepIndex: 2 });
    await prisma.discountGrant.create({
      data: {
        merchantId: MERCHANT,
        customerId: 'c1',
        couponCode: 'WA-OLD222',
        discountLabel: '%10',
        validUntil: new Date('2026-12-03T00:00:00Z'),
        createdAt: new Date('2026-12-01T00:00:00Z'),
      },
    });
    await sendDueMessages(f.deps, NOW);
    expect(f.sent[0].name).toBe('sepet_hatirlatma_2');
    expect(f.gw.addCustomerCoupon).not.toHaveBeenCalled();
    const row = await msg(m.id);
    expect(row).toMatchObject({ status: 'SENT', templateName: 'sepet_hatirlatma_2', couponCode: null });
  });

  it('retries a transient error after 1 minute and fails after 3 attempts', async () => {
    const f = fakes({ sendError: () => new MetaApiError('boom', { code: null, httpStatus: 503 }) });
    const cart = await seedCart();
    const m = await seedMessage(cart.id);
    let now = NOW;
    const delays = [1, 5, 15];
    for (let i = 0; i < 3; i++) {
      const res = await sendDueMessages(f.deps, now);
      expect(res.retried).toBe(1);
      const row = await msg(m.id);
      expect(row).toMatchObject({ status: 'PENDING', attempts: i + 1 });
      expect(row.sendAt.toISOString()).toBe(new Date(now.getTime() + delays[i] * 60_000).toISOString());
      now = row.sendAt;
    }
    const res = await sendDueMessages(f.deps, now);
    expect(res.failed).toBe(1);
    expect(await msg(m.id)).toMatchObject({ status: 'FAILED', error: 'meta:503' });
  });

  it('fails without retrying when the send outcome is unknown (network error)', async () => {
    const f = fakes({ sendError: () => new MetaApiError('timeout', { code: null, httpStatus: null, networkError: true }) });
    const cart = await seedCart();
    const m = await seedMessage(cart.id);
    const res = await sendDueMessages(f.deps, NOW);
    expect(res).toMatchObject({ failed: 1, retried: 0 });
    expect(await msg(m.id)).toMatchObject({ status: 'FAILED', error: 'send_outcome_unknown' });
    await sendDueMessages(f.deps, new Date(NOW.getTime() + 3_600_000));
    expect(f.meta.sendTemplate).toHaveBeenCalledTimes(1);
  });

  it('marks the connection ERROR and disables the flow on an auth error', async () => {
    const f = fakes({ sendError: () => new MetaApiError('bad token', { code: 190, httpStatus: 401 }) });
    await prisma.whatsAppConnection.create({
      data: { merchantId: MERCHANT, connectionKey: 'k1', verifyToken: 'v', status: 'VERIFIED' },
    });
    const cart = await seedCart();
    const cart2 = await seedCart({ cartId: 'chk2', customerId: 'c2' });
    const m = await seedMessage(cart.id);
    const pendingLater = await seedMessage(cart2.id, { sendAt: new Date('2026-12-14T13:00:00Z') });
    await sendDueMessages(f.deps, NOW);
    expect((await msg(m.id)).status).toBe('FAILED');
    expect((await msg(pendingLater.id)).status).toBe('CANCELLED');
    expect((await prisma.whatsAppConnection.findUniqueOrThrow({ where: { merchantId: MERCHANT } })).status).toBe('ERROR');
    expect((await prisma.flowSettings.findUniqueOrThrow({ where: { merchantId: MERCHANT } })).enabled).toBe(false);
    const row = await msg(m.id);
    expect(row.error).not.toMatch(/token/i);
  });

  it('fails messages stuck in SENDING for more than 10 minutes without resending', async () => {
    const f = fakes();
    const cart = await seedCart();
    const stuck = await seedMessage(cart.id, { status: 'SENDING', updatedAt: new Date(NOW.getTime() - 11 * 60_000) });
    const fresh = await seedMessage(cart.id, { stepIndex: 1, status: 'SENDING', updatedAt: new Date(NOW.getTime() - 2 * 60_000) });
    await sendDueMessages(f.deps, NOW);
    expect(await msg(stuck.id)).toMatchObject({ status: 'FAILED', error: 'send_outcome_unknown' });
    expect((await msg(fresh.id)).status).toBe('SENDING');
    expect(f.meta.sendTemplate).not.toHaveBeenCalled();
  });

  it('fails only that message when template params are invalid and continues with others', async () => {
    const f = fakes();
    const cart = await seedCart();
    const cart2 = await seedCart({ cartId: 'chk2', customerId: 'c2' });
    const bad = await seedMessage(cart.id, { sendAt: new Date('2026-12-14T11:50:00Z') });
    const good = await seedMessage(cart2.id);
    vi.mocked(buildTemplateParams).mockImplementationOnce(() => {
      throw new Error('Template parameter must not be empty');
    });
    const res = await sendDueMessages(f.deps, NOW);
    expect(res).toMatchObject({ sent: 1, failed: 1 });
    expect(await msg(bad.id)).toMatchObject({ status: 'FAILED', error: 'template_params' });
    expect((await msg(good.id)).status).toBe('SENT');
  });

  it('keeps the coupon on a transient discount-step error and reuses it on retry', async () => {
    let fail = true;
    const f = fakes({ sendError: () => (fail ? new MetaApiError('429', { code: 130429, httpStatus: 429 }) : null) });
    const cart = await seedCart();
    const m = await seedMessage(cart.id, { stepIndex: 2 });
    await sendDueMessages(f.deps, NOW);
    const afterFirst = await msg(m.id);
    expect(afterFirst).toMatchObject({ status: 'PENDING', attempts: 1 });
    expect(afterFirst.couponCode).toMatch(/^WA-/);
    fail = false;
    await sendDueMessages(f.deps, afterFirst.sendAt);
    expect(f.gw.addCustomerCoupon).toHaveBeenCalledTimes(1);
    expect(f.gw.createDiscountCampaign).toHaveBeenCalledTimes(1);
    expect(f.sent).toHaveLength(1);
    expect(f.sent[0].name).toBe('sepet_indirim');
    expect(f.sent[0].bodyParams[3]).toBe(afterFirst.couponCode);
    expect((await msg(m.id)).status).toBe('SENT');
  });

  it('cancels a claimed message whose cart was recovered while it was being processed', async () => {
    const f = fakes();
    const cart = await seedCart();
    const m = await seedMessage(cart.id);
    f.gw.getCustomer.mockImplementation(async () => {
      await prisma.recoveryCart.update({ where: { id: cart.id }, data: { status: 'RECOVERED' } });
      return goodCustomer();
    });
    const res = await sendDueMessages(f.deps, NOW);
    expect(res.cancelled).toBe(1);
    expect((await msg(m.id)).status).toBe('CANCELLED');
    expect(f.meta.sendTemplate).not.toHaveBeenCalled();
  });

  it('retries addCustomerCoupon after a failure: one grant, same code, sent only once registered', async () => {
    const f = fakes();
    f.gw.addCustomerCoupon.mockRejectedValueOnce(new Error('ikas down'));
    const cart = await seedCart();
    const m = await seedMessage(cart.id, { stepIndex: 2 });
    await sendDueMessages(f.deps, NOW);
    const first = await msg(m.id);
    expect(first).toMatchObject({ status: 'PENDING', attempts: 1, error: 'discount_failed' });
    expect(f.meta.sendTemplate).not.toHaveBeenCalled();
    const grants = await prisma.discountGrant.findMany();
    expect(grants).toHaveLength(1);
    expect(grants[0].couponAddedAt).toBeNull();
    await sendDueMessages(f.deps, first.sendAt);
    expect(f.gw.addCustomerCoupon).toHaveBeenCalledTimes(2);
    expect(await prisma.discountGrant.count()).toBe(1);
    expect(f.sent).toHaveLength(1);
    expect(f.sent[0].name).toBe('sepet_indirim');
    expect(f.sent[0].bodyParams[3]).toBe(grants[0].couponCode);
    expect((await prisma.discountGrant.findFirstOrThrow()).couponAddedAt).not.toBeNull();
  });

  it('fails with discount_failed after the last attempt and never falls back to the no-discount template', async () => {
    const f = fakes();
    f.gw.addCustomerCoupon.mockRejectedValue(new Error('ikas down'));
    const cart = await seedCart();
    const m = await seedMessage(cart.id, { stepIndex: 2, attempts: 3 });
    const res = await sendDueMessages(f.deps, NOW);
    expect(res.failed).toBe(1);
    expect(await msg(m.id)).toMatchObject({ status: 'FAILED', error: 'discount_failed' });
    expect(f.meta.sendTemplate).not.toHaveBeenCalled();
  });

  it('issues no second grant for the same customer within 30 days (fallback template)', async () => {
    const f = fakes();
    const cart1 = await seedCart();
    const cart2 = await seedCart({ cartId: 'chk2' });
    await seedMessage(cart1.id, { stepIndex: 2 });
    await seedMessage(cart2.id, { stepIndex: 2 });
    await sendDueMessages(f.deps, NOW);
    expect(await prisma.discountGrant.count()).toBe(1);
    expect(f.gw.addCustomerCoupon).toHaveBeenCalledTimes(1);
    expect(f.sent.map((s) => s.name).sort()).toEqual(['sepet_hatirlatma_2', 'sepet_indirim']);
  });

  it('issues one grant when two concurrent runs process two messages of the same customer', async () => {
    const f = fakes();
    const cart1 = await seedCart();
    const cart2 = await seedCart({ cartId: 'chk2' });
    await seedMessage(cart1.id, { stepIndex: 2 });
    await seedMessage(cart2.id, { stepIndex: 2 });
    await Promise.all([sendDueMessages(f.deps, NOW, 1), sendDueMessages(f.deps, NOW, 1)]);
    expect(await prisma.discountGrant.count()).toBe(1);
    expect(f.gw.addCustomerCoupon).toHaveBeenCalledTimes(1);
    expect(f.sent.filter((s) => s.name === 'sepet_indirim')).toHaveLength(1);
    expect(f.sent).toHaveLength(2);
  });

  it('moves a retry out of quiet hours', async () => {
    const f = fakes({ sendError: () => new MetaApiError('boom', { code: null, httpStatus: 503 }) });
    const cart = await seedCart();
    // 20:58 Istanbul; attempts 1 => 5 minute delay => 21:03, inside 21:00-09:00.
    const now = new Date('2026-12-14T17:58:00Z');
    const m = await seedMessage(cart.id, { attempts: 1, sendAt: new Date('2026-12-14T17:55:00Z') });
    await sendDueMessages(f.deps, now);
    const row = await msg(m.id);
    expect(row).toMatchObject({ status: 'PENDING', attempts: 2, error: 'meta:503' });
    expect(row.sendAt.toISOString()).toBe('2026-12-15T06:00:00.000Z');
  });

  it('defers a late message that would go out inside quiet hours without counting an attempt', async () => {
    const f = fakes();
    const cart = await seedCart();
    // Due 20:50 Istanbul, tick runs late at 21:10 (quiet hours 21:00-09:00).
    const m = await seedMessage(cart.id, { sendAt: new Date('2026-12-14T17:50:00Z') });
    const res = await sendDueMessages(f.deps, new Date('2026-12-14T18:10:00Z'));
    expect(res).toMatchObject({ claimed: 1, sent: 0, deferred: 1, skippedOverdue: 0 });
    const row = await msg(m.id);
    expect(row).toMatchObject({ status: 'PENDING', attempts: 0 });
    expect(row.sendAt.toISOString()).toBe('2026-12-15T06:00:00.000Z');
    expect(f.gw.getCustomer).not.toHaveBeenCalled();
    expect(f.meta.sendTemplate).not.toHaveBeenCalled();

    // At 09:00 it goes out: the overdue rule is measured from the new sendAt.
    const next = await sendDueMessages(f.deps, new Date('2026-12-15T06:00:30Z'));
    expect(next.sent).toBe(1);
    expect((await msg(m.id)).status).toBe('SENT');
  });

  it('cancels when the cart is recovered while the coupon is being delivered', async () => {
    const f = fakes();
    const cart = await seedCart();
    const m = await seedMessage(cart.id, { stepIndex: 2 });
    f.gw.addCustomerCoupon.mockImplementation(async () => {
      await prisma.recoveryCart.update({ where: { id: cart.id }, data: { status: 'RECOVERED' } });
    });
    const res = await sendDueMessages(f.deps, NOW);
    expect(res.cancelled).toBe(1);
    expect((await msg(m.id)).status).toBe('CANCELLED');
    expect(f.meta.sendTemplate).not.toHaveBeenCalled();
  });

  it('cancels when the phone opts out while the coupon is being delivered', async () => {
    const f = fakes();
    const cart = await seedCart();
    const m = await seedMessage(cart.id, { stepIndex: 2 });
    f.gw.addCustomerCoupon.mockImplementation(async () => {
      await prisma.optOut.create({ data: { merchantId: MERCHANT, phone: PHONE, source: 'BUTTON' } });
    });
    const res = await sendDueMessages(f.deps, NOW);
    expect(res.cancelled).toBe(1);
    expect((await msg(m.id)).status).toBe('CANCELLED');
    expect(f.meta.sendTemplate).not.toHaveBeenCalled();
  });

  it('retries when metaFor throws', async () => {
    const f = fakes();
    const cart = await seedCart();
    const m = await seedMessage(cart.id);
    await sendDueMessages({ ...f.deps, metaFor: async () => { throw new Error('db'); } }, NOW);
    expect(await msg(m.id)).toMatchObject({ status: 'PENDING', attempts: 1, error: 'whatsapp_unavailable' });
  });
});
