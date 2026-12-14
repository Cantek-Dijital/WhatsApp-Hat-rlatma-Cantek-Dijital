import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '@/lib/prisma';
import { resetDb } from '../../../test/reset-db';
import { DEFAULT_FLOW_SETTINGS, flowSettingsSchema, loadFlowSettings, saveFlowSettings, type FlowSettingsData } from './settings';

const clone = (): FlowSettingsData => structuredClone(DEFAULT_FLOW_SETTINGS);

describe('flowSettingsSchema', () => {
  it('accepts the defaults', () => expect(flowSettingsSchema.safeParse(DEFAULT_FLOW_SETTINGS).success).toBe(true));
  it('rejects 4 steps', () => {
    const s = clone();
    s.steps[2].withDiscount = false;
    s.steps.push({ delayMinutes: 5000, templateName: 'sepet_indirim', withDiscount: true });
    expect(flowSettingsSchema.safeParse(s).success).toBe(false);
  });
  it('rejects equal or decreasing delays', () => {
    const s = clone();
    s.steps[1].delayMinutes = 60;
    expect(flowSettingsSchema.safeParse(s).success).toBe(false);
    s.steps[1].delayMinutes = 30;
    expect(flowSettingsSchema.safeParse(s).success).toBe(false);
  });
  it('rejects withDiscount on a non-last step', () => {
    const s = clone();
    s.steps[0].withDiscount = true;
    expect(flowSettingsSchema.safeParse(s).success).toBe(false);
  });
  it('rejects value <= 0 and RATIO > 100', () => {
    const s = clone();
    s.discount.value = 0;
    expect(flowSettingsSchema.safeParse(s).success).toBe(false);
    s.discount.value = 101;
    expect(flowSettingsSchema.safeParse(s).success).toBe(false);
    s.discount = { ...s.discount, type: 'FIXED_AMOUNT', value: 150 };
    expect(flowSettingsSchema.safeParse(s).success).toBe(true);
  });
  it('rejects invalid quiet hour times', () => {
    const s = clone();
    s.quietHours = { start: '25:00', end: '09:00' };
    expect(flowSettingsSchema.safeParse(s).success).toBe(false);
  });
});

describe('loadFlowSettings / saveFlowSettings', () => {
  const sendAt0 = new Date('2026-12-14T09:00:00.000Z');
  beforeEach(async () => {
    await resetDb();
  });

  async function seedCart(merchantId = 'm1') {
    await prisma.merchant.create({ data: { id: merchantId, authorizedAppId: `a-${merchantId}`, storeName: 's' } });
    const cart = await prisma.recoveryCart.create({
      data: {
        merchantId,
        cartId: 'c1',
        totalPrice: 100,
        currencyCode: 'TRY',
        lastActivityDate: new Date('2026-12-14T09:00:00+03:00'), // 06:00Z
        status: 'TRACKING',
      },
    });
    const mk = (stepIndex: number, status: 'PENDING' | 'SENT') =>
      prisma.scheduledMessage.create({
        data: { recoveryCartId: cart.id, merchantId, stepIndex, sendAt: sendAt0, status },
      });
    return { cart, mk };
  }

  it('returns defaults and enabled=false when no row exists', async () => {
    const r = await loadFlowSettings('none');
    expect(r).toEqual({ enabled: false, data: DEFAULT_FLOW_SETTINGS, campaignId: null, campaignConfigHash: null });
  });

  it('round-trips saved settings', async () => {
    const s = clone();
    s.minCartTotal = 50;
    await saveFlowSettings('m1', { enabled: true, data: s });
    const r = await loadFlowSettings('m1');
    expect(r.enabled).toBe(true);
    expect(r.data.minCartTotal).toBe(50);
  });

  it('shifts PENDING messages when delays change and leaves SENT alone', async () => {
    const { mk } = await seedCart();
    await saveFlowSettings('m1', { enabled: true, data: clone() });
    const pending = await mk(0, 'PENDING');
    const sent = await mk(1, 'SENT');
    const s = clone();
    s.steps[0].delayMinutes = 120; // 09:00 local + 2h = 11:00 local = 08:00Z
    await saveFlowSettings('m1', { enabled: true, data: s });
    expect((await prisma.scheduledMessage.findUnique({ where: { id: pending.id } }))?.sendAt.toISOString()).toBe(
      '2026-12-14T08:00:00.000Z',
    );
    expect((await prisma.scheduledMessage.findUnique({ where: { id: sent.id } }))?.sendAt.toISOString()).toBe(
      sendAt0.toISOString(),
    );
  });

  it('cancels PENDING messages whose step no longer exists', async () => {
    const { mk } = await seedCart();
    await saveFlowSettings('m1', { enabled: true, data: clone() });
    const m = await mk(2, 'PENDING');
    const s = clone();
    s.steps = s.steps.slice(0, 2);
    s.steps[1].withDiscount = false;
    await saveFlowSettings('m1', { enabled: true, data: s });
    expect((await prisma.scheduledMessage.findUnique({ where: { id: m.id } }))?.status).toBe('CANCELLED');
  });

  it('cancels PENDING messages when disabled', async () => {
    const { mk } = await seedCart();
    await saveFlowSettings('m1', { enabled: true, data: clone() });
    const p = await mk(0, 'PENDING');
    const sent = await mk(1, 'SENT');
    await saveFlowSettings('m1', { enabled: false, data: clone() });
    expect((await prisma.scheduledMessage.findUnique({ where: { id: p.id } }))?.status).toBe('CANCELLED');
    expect((await prisma.scheduledMessage.findUnique({ where: { id: sent.id } }))?.status).toBe('SENT');
  });
});
