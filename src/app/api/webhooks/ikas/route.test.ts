import crypto from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { resetDb } from '../../../../../test/reset-db';
import { POST } from './route';

const SECRET = 'test-client-secret';

function sign(data: string) {
  return crypto.createHmac('sha256', SECRET).update(data, 'utf8').digest('hex');
}

function req(body: unknown) {
  return new NextRequest('http://localhost/api/webhooks/ikas', { method: 'POST', body: JSON.stringify(body) });
}

beforeEach(async () => {
  process.env.CLIENT_SECRET = SECRET;
  await resetDb();
});

describe('POST /api/webhooks/ikas', () => {
  it('rejects a request with an invalid signature with 401', async () => {
    const res = await POST(
      req({ scope: 'store/app/deleted', merchantId: 'm1', data: '{}', signature: 'bad', authorizedAppId: 'a' }),
    );
    expect(res.status).toBe(401);
  });

  it('recovers the checkout referenced by a signed order/created webhook', async () => {
    await prisma.merchant.create({ data: { id: 'm1', authorizedAppId: 'a1', storeName: 'T' } });
    const cart = await prisma.recoveryCart.create({
      data: {
        merchantId: 'm1', cartId: 'chk1', totalPrice: 100, currencyCode: 'TRY',
        lastActivityDate: new Date(), status: 'TRACKING',
      },
    });
    const data = JSON.stringify({ id: 'o1', checkoutId: 'chk1', cartId: 'cart-x', customerId: 'c1', totalFinalPrice: 120 });
    const res = await POST(
      req({ scope: 'store/order/created', merchantId: 'm1', data, signature: sign(data), authorizedAppId: 'a1' }),
    );
    expect(res.status).toBe(200);
    const after = await prisma.recoveryCart.findUniqueOrThrow({ where: { id: cart.id } });
    expect(after.status).toBe('RECOVERED');
    expect(after.recoveredOrderId).toBe('o1');
  });

  it('ignores an order/created payload without an order id', async () => {
    await prisma.merchant.create({ data: { id: 'm1', authorizedAppId: 'a1', storeName: 'T' } });
    const cart = await prisma.recoveryCart.create({
      data: { merchantId: 'm1', cartId: 'chk1', totalPrice: 100, currencyCode: 'TRY', lastActivityDate: new Date(), status: 'TRACKING' },
    });
    const data = JSON.stringify({ checkoutId: 'chk1', totalFinalPrice: 5 });
    const res = await POST(
      req({ scope: 'store/order/created', merchantId: 'm1', data, signature: sign(data), authorizedAppId: 'a1' }),
    );
    expect(res.status).toBe(200);
    expect((await prisma.recoveryCart.findUniqueOrThrow({ where: { id: cart.id } })).status).toBe('TRACKING');
  });

  it('is a 200 no-op for an unknown merchant', async () => {
    const data = '{"id":"o1"}';
    const res = await POST(
      req({ scope: 'store/order/created', merchantId: 'nope', data, signature: sign(data), authorizedAppId: 'a' }),
    );
    expect(res.status).toBe(200);
  });
});
