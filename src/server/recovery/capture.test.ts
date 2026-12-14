import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '@/lib/prisma';
import { resetDb } from '../../../test/reset-db';
import type { AbandonedCart, IkasGateway } from '../ikas/gateway';
import type { CustomerSnapshot } from './eligibility';
import { captureMerchantCarts, isCaptureDue } from './capture';

const MERCHANT = 'm1';
// 21:30 Istanbul (UTC+3) -> every step lands in quiet hours.
const LAST_ACTIVITY = new Date('2026-12-14T18:30:00Z');
const NOW = new Date('2026-12-14T19:00:00Z');

const goodCustomer = (id = 'c1', phone = '05321234567'): CustomerSnapshot => ({
  id,
  firstName: 'Ayşe',
  phone,
  smsSubscriptionStatus: 'SUBSCRIBED',
});

function cart(over: Partial<AbandonedCart> = {}): AbandonedCart {
  return {
    id: 'chk1',
    customerId: 'c1',
    totalPrice: 250,
    currencyCode: 'TRY',
    lastActivityDate: LAST_ACTIVITY,
    itemNames: ['Kazak', 'Atkı'],
    itemCount: 2,
    ...over,
  };
}

function fakeGateway(opts: {
  carts?: AbandonedCart[];
  customers?: Record<string, CustomerSnapshot | null>;
  recovered?: string[];
}): IkasGateway {
  const customers = opts.customers ?? { c1: goodCustomer() };
  const gateway: Pick<IkasGateway, 'listAbandonedCarts' | 'listRecoveredCartIds' | 'getCustomer'> = {
    listAbandonedCarts: async ({ page }) => ({ carts: page === 1 ? (opts.carts ?? []) : [], hasNext: false }),
    listRecoveredCartIds: async (ids) => ids.filter((id) => (opts.recovered ?? []).includes(id)),
    getCustomer: async (id) => customers[id] ?? null,
  };
  return gateway as IkasGateway;
}

async function messages(cartId = 'chk1') {
  const rc = await prisma.recoveryCart.findUniqueOrThrow({ where: { merchantId_cartId: { merchantId: MERCHANT, cartId } } });
  return prisma.scheduledMessage.findMany({ where: { recoveryCartId: rc.id }, orderBy: { stepIndex: 'asc' } });
}

beforeEach(async () => {
  await resetDb();
  await prisma.merchant.create({ data: { id: MERCHANT, authorizedAppId: 'app1', storeName: 'Test' } });
});

describe('captureMerchantCarts', () => {
  it('tracks an eligible cart and schedules three messages at 60/1440/2880 minutes shifted out of quiet hours', async () => {
    const res = await captureMerchantCarts(MERCHANT, fakeGateway({ carts: [cart()] }), NOW);
    expect(res).toMatchObject({ scanned: 1, tracked: 1, skipped: 0 });
    const rc = await prisma.recoveryCart.findFirstOrThrow({ where: { merchantId: MERCHANT } });
    expect(rc).toMatchObject({
      status: 'TRACKING',
      phone: '+905321234567',
      customerFirstName: 'Ayşe',
      cartId: 'chk1',
      productSummary: 'Kazak ve 1 ürün daha',
    });
    const msgs = await messages();
    expect(msgs.map((m) => m.status)).toEqual(['PENDING', 'PENDING', 'PENDING']);
    expect(msgs.map((m) => m.sendAt.toISOString())).toEqual([
      '2026-12-15T06:00:00.000Z',
      '2026-12-16T06:00:00.000Z',
      '2026-12-17T06:00:00.000Z',
    ]);
    const merchant = await prisma.merchant.findUniqueOrThrow({ where: { id: MERCHANT } });
    expect(merchant.lastCaptureAt?.toISOString()).toBe(NOW.toISOString());
  });

  it('skips a guest cart', async () => {
    const res = await captureMerchantCarts(MERCHANT, fakeGateway({ carts: [cart({ customerId: null })] }), NOW);
    expect(res.skipped).toBe(1);
    const rc = await prisma.recoveryCart.findFirstOrThrow({ where: { merchantId: MERCHANT } });
    expect(rc).toMatchObject({ status: 'SKIPPED', skipReason: 'GUEST' });
    expect(await prisma.scheduledMessage.count()).toBe(0);
  });

  it('skips a customer without SMS consent', async () => {
    const gw = fakeGateway({ carts: [cart()], customers: { c1: { ...goodCustomer(), smsSubscriptionStatus: 'NOT_SUBSCRIBED' } } });
    await captureMerchantCarts(MERCHANT, gw, NOW);
    const rc = await prisma.recoveryCart.findFirstOrThrow({ where: { merchantId: MERCHANT } });
    expect(rc).toMatchObject({ status: 'SKIPPED', skipReason: 'NO_CONSENT' });
    expect(await prisma.scheduledMessage.count()).toBe(0);
  });

  it('skips an opted-out phone', async () => {
    await prisma.optOut.create({ data: { merchantId: MERCHANT, phone: '+905321234567', source: 'TEXT' } });
    await captureMerchantCarts(MERCHANT, fakeGateway({ carts: [cart()] }), NOW);
    const rc = await prisma.recoveryCart.findFirstOrThrow({ where: { merchantId: MERCHANT } });
    expect(rc).toMatchObject({ status: 'SKIPPED', skipReason: 'OPTED_OUT' });
    expect(await prisma.scheduledMessage.count()).toBe(0);
  });

  it('is idempotent across two runs', async () => {
    const gw = fakeGateway({ carts: [cart()] });
    await captureMerchantCarts(MERCHANT, gw, NOW);
    const second = await captureMerchantCarts(MERCHANT, gw, new Date(NOW.getTime() + 5 * 60_000));
    expect(second).toMatchObject({ scanned: 1, tracked: 0, rescheduled: 0 });
    expect(await prisma.recoveryCart.count()).toBe(1);
    expect(await prisma.scheduledMessage.count()).toBe(3);
  });

  it('reschedules only pending messages when lastActivityDate changes', async () => {
    await captureMerchantCarts(MERCHANT, fakeGateway({ carts: [cart()] }), NOW);
    const before = await messages();
    await prisma.scheduledMessage.update({ where: { id: before[0].id }, data: { status: 'SENT' } });

    const later = new Date(LAST_ACTIVITY.getTime() + 14 * 3_600_000);
    const res = await captureMerchantCarts(MERCHANT, fakeGateway({ carts: [cart({ lastActivityDate: later })] }), NOW);
    expect(res.rescheduled).toBe(1);

    const after = await messages();
    expect(after[0].status).toBe('SENT');
    expect(after[0].sendAt.toISOString()).toBe(before[0].sendAt.toISOString());
    // 08:30Z = 11:30 local: steps now land mid-day, no quiet-hours shift.
    expect(after[1].sendAt.toISOString()).toBe('2026-12-16T08:30:00.000Z');
    expect(after[2].sendAt.toISOString()).toBe('2026-12-17T08:30:00.000Z');
    expect(after[1].sendAt.toISOString()).not.toBe(before[1].sendAt.toISOString());
    const rc = await prisma.recoveryCart.findFirstOrThrow({ where: { merchantId: MERCHANT } });
    expect(rc.lastActivityDate.toISOString()).toBe(later.toISOString());
  });

  it('supersedes the older cart of the same customer and continues from the next step', async () => {
    await captureMerchantCarts(MERCHANT, fakeGateway({ carts: [cart()] }), NOW);
    const old = await messages();
    await prisma.scheduledMessage.update({ where: { id: old[0].id }, data: { status: 'SENT' } });
    await prisma.recoveryCart.update({ where: { merchantId_cartId: { merchantId: MERCHANT, cartId: 'chk1' } }, data: { stepsSent: 1 } });

    const newer = cart({ id: 'chk2', lastActivityDate: new Date(LAST_ACTIVITY.getTime() + 3_600_000) });
    await captureMerchantCarts(MERCHANT, fakeGateway({ carts: [newer] }), NOW);

    const oldCart = await prisma.recoveryCart.findUniqueOrThrow({ where: { merchantId_cartId: { merchantId: MERCHANT, cartId: 'chk1' } } });
    expect(oldCart.status).toBe('SUPERSEDED');
    const oldMsgs = await messages('chk1');
    expect(oldMsgs.map((m) => m.status)).toEqual(['SENT', 'CANCELLED', 'CANCELLED']);

    const newCart = await prisma.recoveryCart.findUniqueOrThrow({ where: { merchantId_cartId: { merchantId: MERCHANT, cartId: 'chk2' } } });
    expect(newCart).toMatchObject({ status: 'TRACKING', stepsSent: 1 });
    const newMsgs = await messages('chk2');
    expect(newMsgs.map((m) => m.stepIndex)).toEqual([1, 2]);
    expect(newMsgs.every((m) => m.status === 'PENDING')).toBe(true);
  });

  it('does not reschedule a message already SENDING on the superseded cart (no double send)', async () => {
    await captureMerchantCarts(MERCHANT, fakeGateway({ carts: [cart()] }), NOW);
    const old = await messages();
    await prisma.scheduledMessage.update({ where: { id: old[1].id }, data: { status: 'SENDING' } });

    const newer = cart({ id: 'chk2', lastActivityDate: new Date(LAST_ACTIVITY.getTime() + 3_600_000) });
    await captureMerchantCarts(MERCHANT, fakeGateway({ carts: [newer] }), NOW);

    expect((await messages('chk1')).map((m) => m.status)).toEqual(['CANCELLED', 'SENDING', 'CANCELLED']);
    const newCart = await prisma.recoveryCart.findUniqueOrThrow({ where: { merchantId_cartId: { merchantId: MERCHANT, cartId: 'chk2' } } });
    expect(newCart.stepsSent).toBe(2);
    expect((await messages('chk2')).map((m) => m.stepIndex)).toEqual([2]);
  });

  it('stores a newly seen older cart as SUPERSEDED without touching the newer tracked cart', async () => {
    await captureMerchantCarts(MERCHANT, fakeGateway({ carts: [cart()] }), NOW);
    const older = cart({ id: 'chk0', lastActivityDate: new Date(LAST_ACTIVITY.getTime() - 3_600_000) });
    const res = await captureMerchantCarts(MERCHANT, fakeGateway({ carts: [older, cart()] }), NOW);
    expect(res.tracked).toBe(0);
    const oldRc = await prisma.recoveryCart.findUniqueOrThrow({ where: { merchantId_cartId: { merchantId: MERCHANT, cartId: 'chk0' } } });
    expect(oldRc.status).toBe('SUPERSEDED');
    expect(await messages('chk0')).toHaveLength(0);
    const rc = await prisma.recoveryCart.findUniqueOrThrow({ where: { merchantId_cartId: { merchantId: MERCHANT, cartId: 'chk1' } } });
    expect(rc.status).toBe('TRACKING');
    expect((await messages('chk1')).map((m) => m.status)).toEqual(['PENDING', 'PENDING', 'PENDING']);
  });

  it('reads every page until hasNext is false', async () => {
    const calls: Array<{ page: number; limit: number }> = [];
    const gw = {
      listAbandonedCarts: async ({ page, limit }: { page: number; limit: number }) => {
        calls.push({ page, limit });
        return page === 1
          ? { carts: [cart({ id: 'a', customerId: 'c1' })], hasNext: true }
          : { carts: [cart({ id: 'b', customerId: 'c2', lastActivityDate: new Date(LAST_ACTIVITY.getTime() + 1000) })], hasNext: false };
      },
      listRecoveredCartIds: async () => [],
      getCustomer: async (id: string) => goodCustomer(id, id === 'c1' ? '05321234567' : '05329876543'),
    } as unknown as IkasGateway;
    const res = await captureMerchantCarts(MERCHANT, gw, NOW);
    expect(calls).toEqual([{ page: 1, limit: 50 }, { page: 2, limit: 50 }]);
    expect(res).toMatchObject({ scanned: 2, tracked: 2 });
  });

  it('cancels pending messages when ikas reports the cart recovered', async () => {
    await captureMerchantCarts(MERCHANT, fakeGateway({ carts: [cart()] }), NOW);
    const res = await captureMerchantCarts(MERCHANT, fakeGateway({ carts: [], recovered: ['chk1'] }), NOW);
    expect(res.cancelledRecovered).toBe(1);
    const rc = await prisma.recoveryCart.findFirstOrThrow({ where: { merchantId: MERCHANT } });
    expect(rc.status).toBe('RECOVERED');
    expect(rc.recoveredAt?.toISOString()).toBe(NOW.toISOString());
    expect((await messages()).map((m) => m.status)).toEqual(['CANCELLED', 'CANCELLED', 'CANCELLED']);
  });

  it('does not track a cart already stored as RECOVERED', async () => {
    await prisma.recoveryCart.create({
      data: {
        merchantId: MERCHANT,
        cartId: 'chk1',
        customerId: 'c1',
        totalPrice: 250,
        currencyCode: 'TRY',
        lastActivityDate: LAST_ACTIVITY,
        status: 'RECOVERED',
      },
    });
    const res = await captureMerchantCarts(MERCHANT, fakeGateway({ carts: [cart()] }), NOW);
    expect(res.tracked).toBe(0);
    const rc = await prisma.recoveryCart.findFirstOrThrow({ where: { merchantId: MERCHANT } });
    expect(rc.status).toBe('RECOVERED');
    expect(await prisma.scheduledMessage.count()).toBe(0);
  });

  it('expires a tracking cart with no pending messages after 7 days', async () => {
    const old = new Date(NOW.getTime() - 8 * 86_400_000);
    await prisma.recoveryCart.create({
      data: {
        merchantId: MERCHANT,
        cartId: 'chk1',
        customerId: 'c1',
        totalPrice: 250,
        currencyCode: 'TRY',
        lastActivityDate: old,
        status: 'TRACKING',
        stepsSent: 3,
      },
    });
    await captureMerchantCarts(MERCHANT, fakeGateway({ carts: [] }), NOW);
    const rc = await prisma.recoveryCart.findFirstOrThrow({ where: { merchantId: MERCHANT } });
    expect(rc.status).toBe('EXPIRED');
  });

  it('throws when the merchant does not exist', async () => {
    await expect(captureMerchantCarts('nope', fakeGateway({}), NOW)).rejects.toThrow();
  });
});

describe('isCaptureDue', () => {
  it('is due when never captured, not due after 4 minutes, due after 5', () => {
    expect(isCaptureDue(null, NOW, 5)).toBe(true);
    expect(isCaptureDue(new Date(NOW.getTime() - 4 * 60_000), NOW, 5)).toBe(false);
    expect(isCaptureDue(new Date(NOW.getTime() - 5 * 60_000), NOW, 5)).toBe(true);
  });
});
