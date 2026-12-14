import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '@/lib/prisma';
import { resetDb } from '../../../test/reset-db';
import { getOverviewStats, listHistory } from './stats';

const M = 'm1';
const NOW = new Date('2026-12-14T12:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

let seq = 0;
async function cart(over: Record<string, unknown> = {}, merchantId = M) {
  seq += 1;
  return prisma.recoveryCart.create({
    data: {
      merchantId, cartId: `chk${seq}`, customerId: 'c1', phone: '+905321234567', customerFirstName: 'Ayşe',
      totalPrice: 200, currencyCode: 'TRY', lastActivityDate: daysAgo(1), createdAt: daysAgo(1),
      status: 'TRACKING', ...over,
    },
  });
}

beforeEach(async () => {
  await resetDb();
  seq = 0;
  await prisma.merchant.create({ data: { id: M, authorizedAppId: 'app1', storeName: 'T' } });
  await prisma.merchant.create({ data: { id: 'm2', authorizedAppId: 'app2', storeName: 'U' } });
});

describe('getOverviewStats', () => {
  it('excludes carts older than 30 days and SKIPPED carts from capturedCarts', async () => {
    await cart();
    await cart({ status: 'EXPIRED' });
    await cart({ status: 'SKIPPED', skipReason: 'GUEST' });
    await cart({ createdAt: daysAgo(31), lastActivityDate: daysAgo(31) });
    const stats = await getOverviewStats(M, NOW);
    expect(stats.capturedCarts).toBe(2);
  });

  it('counts a recovered cart only when at least one message was sent', async () => {
    await cart({ status: 'RECOVERED', stepsSent: 0, recoveredTotal: 500, recoveredWithCoupon: false });
    await cart({ status: 'RECOVERED', stepsSent: 2, recoveredTotal: 300, recoveredWithCoupon: true });
    await cart({ status: 'RECOVERED', stepsSent: 1, recoveredTotal: 100, recoveredWithCoupon: false });
    const stats = await getOverviewStats(M, NOW);
    expect(stats).toMatchObject({ capturedCarts: 3, recoveredCarts: 2, recoveredRevenue: 400, recoveredWithCoupon: 1, currencyCode: 'TRY' });
  });

  it('counts sent messages of the last 30 days for this merchant only', async () => {
    const mine = await cart();
    const other = await cart({}, 'm2');
    const msg = (cartId: string, merchantId: string, stepIndex: number, status: 'SENT' | 'FAILED' | 'READ', sentAt: Date | null) =>
      prisma.scheduledMessage.create({
        data: { recoveryCartId: cartId, merchantId, stepIndex, sendAt: NOW, status, sentAt },
      });
    await msg(mine.id, M, 0, 'SENT', daysAgo(2));
    await msg(mine.id, M, 1, 'READ', daysAgo(1));
    await msg(mine.id, M, 2, 'FAILED', null);
    await msg(other.id, 'm2', 0, 'SENT', daysAgo(1));
    expect((await getOverviewStats(M, NOW)).messagesSent).toBe(2);
  });

  it('returns zeros and TRY with no data', async () => {
    expect(await getOverviewStats(M, NOW)).toEqual({
      capturedCarts: 0, messagesSent: 0, recoveredCarts: 0, recoveredRevenue: 0, recoveredWithCoupon: 0, currencyCode: 'TRY',
    });
  });
});

describe('listHistory', () => {
  it('masks the phone and never returns another merchant\'s rows', async () => {
    await cart();
    await cart({}, 'm2');
    const { rows, hasNext } = await listHistory(M, 1);
    expect(rows).toHaveLength(1);
    expect(hasNext).toBe(false);
    expect(rows[0].maskedPhone).toBe('+90 5** *** 45 67');
    expect(JSON.stringify(rows)).not.toContain('5321234567');
  });

  it('orders by lastActivityDate desc, paginates and reports hasNext', async () => {
    for (let i = 1; i <= 3; i++) await cart({ lastActivityDate: daysAgo(i) });
    const first = await listHistory(M, 1, 2);
    expect(first.rows).toHaveLength(2);
    expect(first.hasNext).toBe(true);
    expect(first.rows[0].lastActivityDate > first.rows[1].lastActivityDate).toBe(true);
    const second = await listHistory(M, 2, 2);
    expect(second.rows).toHaveLength(1);
    expect(second.hasNext).toBe(false);
  });

  it('includes steps ordered by index, coupon and recovered flag', async () => {
    const c = await cart({ status: 'RECOVERED', stepsSent: 1, couponCode: 'WA-ABC234' });
    await prisma.scheduledMessage.create({ data: { recoveryCartId: c.id, merchantId: M, stepIndex: 1, sendAt: NOW, status: 'PENDING' } });
    await prisma.scheduledMessage.create({
      data: { recoveryCartId: c.id, merchantId: M, stepIndex: 0, sendAt: NOW, status: 'SENT', sentAt: daysAgo(1) },
    });
    const { rows } = await listHistory(M, 1);
    expect(rows[0].steps.map((s) => [s.stepIndex, s.status])).toEqual([[0, 'SENT'], [1, 'PENDING']]);
    expect(rows[0]).toMatchObject({ recovered: true, couponCode: 'WA-ABC234', totalPrice: 200 });
  });

  it('has a null masked phone when there is none', async () => {
    await cart({ phone: null, status: 'SKIPPED', skipReason: 'NO_PHONE' });
    expect((await listHistory(M, 1)).rows[0]).toMatchObject({ maskedPhone: null, skipReason: 'NO_PHONE' });
  });
});
