import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '@/lib/prisma';
import { resetDb } from '../../../test/reset-db';
import { anonymizeOldCarts } from './retention';

const NOW = new Date('2026-12-14T12:00:00Z');
const DAY = 86_400_000;

async function seed(cartId: string, ageDays: number) {
  return prisma.recoveryCart.create({
    data: {
      merchantId: 'm1',
      cartId,
      customerId: 'c1',
      phone: '+905321234567',
      customerFirstName: 'Ayşe',
      productSummary: 'Kazak',
      totalPrice: '100.00',
      currencyCode: 'TRY',
      lastActivityDate: new Date(NOW.getTime() - ageDays * DAY),
      status: 'EXPIRED',
    },
  });
}

describe('anonymizeOldCarts', () => {
  beforeEach(resetDb);

  it('clears personal fields after 90 days and leaves newer carts', async () => {
    const old = await seed('old', 91);
    const fresh = await seed('fresh', 89);

    expect(await anonymizeOldCarts(NOW)).toBe(1);

    const o = await prisma.recoveryCart.findUniqueOrThrow({ where: { id: old.id } });
    expect(o.phone).toBeNull();
    expect(o.customerFirstName).toBeNull();
    expect(o.productSummary).toBeNull();
    expect(o.anonymizedAt).toEqual(NOW);
    expect(o.status).toBe('EXPIRED');
    expect(o.totalPrice.toString()).toBe('100');

    const f = await prisma.recoveryCart.findUniqueOrThrow({ where: { id: fresh.id } });
    expect(f.phone).toBe('+905321234567');
    expect(f.anonymizedAt).toBeNull();

    expect(await anonymizeOldCarts(NOW)).toBe(0);
  });
});
