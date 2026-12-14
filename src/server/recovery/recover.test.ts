import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '@/lib/prisma';
import { resetDb } from '../../../test/reset-db';
import type { AbandonedCart, IkasGateway } from '../ikas/gateway';
import { captureMerchantCarts } from './capture';
import { handleAppDeleted, handleOrderCreated, type OrderCreatedPayload } from './recover';

const M = 'm1';
const NOW = new Date('2026-12-14T12:00:00Z');

const order = (over: Partial<OrderCreatedPayload> = {}): OrderCreatedPayload => ({
  id: 'o1', cartId: 'chk1', customerId: 'c1', couponCode: null, totalFinalPrice: 250, ...over,
});

async function makeCart(over: Record<string, unknown> = {}) {
  const cart = await prisma.recoveryCart.create({
    data: {
      merchantId: M, cartId: 'chk1', customerId: 'c1', phone: '+905321234567', customerFirstName: 'Ayşe',
      totalPrice: 200, currencyCode: 'TRY', lastActivityDate: new Date('2026-12-14T10:00:00Z'),
      status: 'TRACKING', ...over,
    },
  });
  for (const stepIndex of [0, 1, 2]) {
    await prisma.scheduledMessage.create({
      data: { recoveryCartId: cart.id, merchantId: M, stepIndex, sendAt: new Date('2026-12-15T10:00:00Z') },
    });
  }
  return cart;
}

beforeEach(async () => {
  await resetDb();
  await prisma.merchant.create({ data: { id: M, authorizedAppId: 'app1', storeName: 'T' } });
});

describe('handleOrderCreated', () => {
  it('recovers by cartId and cancels pending messages', async () => {
    const cart = await makeCart();
    await prisma.scheduledMessage.update({
      where: { recoveryCartId_stepIndex: { recoveryCartId: cart.id, stepIndex: 0 } },
      data: { status: 'SENT' },
    });
    expect(await handleOrderCreated(M, order(), NOW)).toBe('recovered');
    const after = await prisma.recoveryCart.findUniqueOrThrow({ where: { id: cart.id } });
    expect(after).toMatchObject({ status: 'RECOVERED', recoveredOrderId: 'o1', recoveredAt: NOW, recoveredWithCoupon: false });
    expect(Number(after.recoveredTotal)).toBe(250);
    const msgs = await prisma.scheduledMessage.findMany({ where: { recoveryCartId: cart.id }, orderBy: { stepIndex: 'asc' } });
    expect(msgs.map((m) => m.status)).toEqual(['SENT', 'CANCELLED', 'CANCELLED']);
  });

  it('recovers by customer when no cart matches the cartId', async () => {
    const cart = await makeCart();
    expect(await handleOrderCreated(M, order({ cartId: 'other' }), NOW)).toBe('recovered');
    expect((await prisma.recoveryCart.findUniqueOrThrow({ where: { id: cart.id } })).status).toBe('RECOVERED');
    const early = await prisma.recoveryCart.findUnique({ where: { merchantId_cartId: { merchantId: M, cartId: 'other' } } });
    expect(early).toMatchObject({ status: 'RECOVERED', stepsSent: 0, recoveredOrderId: 'o1' });
  });

  it.each(['SUPERSEDED', 'SKIPPED'] as const)('recovers the active cart when ordering from a %s checkout', async (status) => {
    await prisma.recoveryCart.create({
      data: {
        merchantId: M, cartId: 'chkA', customerId: 'c1', totalPrice: 100, currencyCode: 'TRY',
        lastActivityDate: new Date('2026-12-13T10:00:00Z'), status,
      },
    });
    const b = await makeCart({ cartId: 'chkB' });
    expect(await handleOrderCreated(M, order({ cartId: 'chkA', customerId: null }), NOW)).toBe('recovered');
    expect((await prisma.recoveryCart.findUniqueOrThrow({ where: { id: b.id } })).status).toBe('RECOVERED');
    expect(await prisma.scheduledMessage.count({ where: { recoveryCartId: b.id, status: 'PENDING' } })).toBe(0);
    expect((await prisma.recoveryCart.findUniqueOrThrow({ where: { merchantId_cartId: { merchantId: M, cartId: 'chkA' } } })).status).toBe(status);
  });

  it('returns no-match for a SUPERSEDED checkout when no active cart exists', async () => {
    await prisma.recoveryCart.create({
      data: { merchantId: M, cartId: 'chkA', customerId: 'c1', totalPrice: 100, currencyCode: 'TRY', lastActivityDate: NOW, status: 'SUPERSEDED' },
    });
    expect(await handleOrderCreated(M, order({ cartId: 'chkA' }), NOW)).toBe('no-match');
  });

  it('does not match carts older than 7 days by customer', async () => {
    await makeCart({ lastActivityDate: new Date('2026-12-01T10:00:00Z') });
    expect(await handleOrderCreated(M, order({ cartId: null }), NOW)).toBe('no-match');
  });

  it("never touches another merchant's cart", async () => {
    await prisma.merchant.create({ data: { id: 'm2', authorizedAppId: 'app2', storeName: 'T2' } });
    const cart = await makeCart();
    expect(await handleOrderCreated('m2', order(), NOW)).toBe('no-match');
    expect((await prisma.recoveryCart.findUniqueOrThrow({ where: { id: cart.id } })).status).toBe('TRACKING');
    expect(await prisma.scheduledMessage.count({ where: { recoveryCartId: cart.id, status: 'PENDING' } })).toBe(3);
  });

  it('marks recoveredWithCoupon when the order used the cart coupon', async () => {
    const cart = await makeCart({ couponCode: 'WA-ABC234' });
    await handleOrderCreated(M, order({ couponCode: 'WA-ABC234' }), NOW);
    expect((await prisma.recoveryCart.findUniqueOrThrow({ where: { id: cart.id } })).recoveredWithCoupon).toBe(true);
  });

  it('is idempotent for a duplicate webhook', async () => {
    const cart = await makeCart();
    expect(await handleOrderCreated(M, order(), NOW)).toBe('recovered');
    expect(await handleOrderCreated(M, order({ id: 'o2' }), new Date(NOW.getTime() + 1000))).toBe('already-recovered');
    const after = await prisma.recoveryCart.findUniqueOrThrow({ where: { id: cart.id } });
    expect(after.recoveredOrderId).toBe('o1');
    expect(after.recoveredAt).toEqual(NOW);
  });

  it('records an early order so a later capture does not track the cart', async () => {
    expect(await handleOrderCreated(M, order(), NOW)).toBe('no-match');
    expect(await handleOrderCreated(M, order(), NOW)).toBe('already-recovered');

    const abandoned: AbandonedCart = {
      id: 'chk1', customerId: 'c1', totalPrice: 250, currencyCode: 'TRY',
      lastActivityDate: new Date('2026-12-14T10:00:00Z'), itemNames: ['Kazak'], itemCount: 1,
    };
    const gw = {
      listAbandonedCarts: async ({ page }: { page: number }) => ({ carts: page === 1 ? [abandoned] : [], hasNext: false }),
      listRecoveredCartIds: async () => [],
      getCustomer: async () => ({ id: 'c1', firstName: 'Ayşe', phone: '05321234567', smsSubscriptionStatus: 'SUBSCRIBED' }),
    } as unknown as IkasGateway;
    await captureMerchantCarts(M, gw, NOW);

    const rc = await prisma.recoveryCart.findUniqueOrThrow({ where: { merchantId_cartId: { merchantId: M, cartId: 'chk1' } } });
    expect(rc.status).toBe('RECOVERED');
    expect(await prisma.scheduledMessage.count({ where: { recoveryCartId: rc.id } })).toBe(0);
  });
});

describe('handleAppDeleted', () => {
  it('removes secrets and personal data', async () => {
    const cart = await makeCart();
    await prisma.whatsAppConnection.create({
      data: { merchantId: M, connectionKey: 'k1', verifyToken: 'v', accessTokenEnc: 'enc', appSecretEnc: 'enc2' },
    });
    await prisma.optOut.create({ data: { merchantId: M, phone: '+905321234567', source: 'TEXT' } });
    await prisma.flowSettings.create({ data: { merchantId: M, enabled: true, settingsJson: {} } });
    await prisma.merchant.create({ data: { id: 'm2', authorizedAppId: 'app2', storeName: 'Other' } });
    await prisma.whatsAppConnection.create({ data: { merchantId: 'm2', connectionKey: 'k2', verifyToken: 'v' } });
    const token = (id: string, merchantId: string) => ({
      id, authorizedAppId: id, merchantId, accessToken: 'at', tokenType: 'bearer', expiresIn: 3600,
      expireDate: NOW, refreshToken: 'rt',
    });
    await prisma.authToken.create({ data: token('app1', M) });
    await prisma.authToken.create({ data: token('app2', 'm2') });

    await handleAppDeleted(M, NOW);

    expect(await prisma.authToken.count({ where: { merchantId: M } })).toBe(0);
    expect(await prisma.authToken.count({ where: { merchantId: 'm2' } })).toBe(1);
    expect(await prisma.merchant.count({ where: { id: M } })).toBe(1);

    expect(await prisma.whatsAppConnection.count({ where: { merchantId: M } })).toBe(0);
    expect(await prisma.whatsAppConnection.count({ where: { merchantId: 'm2' } })).toBe(1);
    expect(await prisma.optOut.count({ where: { merchantId: M } })).toBe(0);
    const after = await prisma.recoveryCart.findUniqueOrThrow({ where: { id: cart.id } });
    expect(after).toMatchObject({ phone: null, customerFirstName: null, anonymizedAt: NOW });
    expect(await prisma.scheduledMessage.count({ where: { recoveryCartId: cart.id, status: 'PENDING' } })).toBe(0);
    expect((await prisma.flowSettings.findUniqueOrThrow({ where: { merchantId: M } })).enabled).toBe(false);
    expect((await prisma.merchant.findUniqueOrThrow({ where: { id: M } })).uninstalledAt).toEqual(NOW);
  });
});
