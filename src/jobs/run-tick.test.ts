import { Client } from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@/lib/prisma';
import { resetDb } from '../../test/reset-db';
import type { AbandonedCart, IkasGateway } from '@/server/ikas/gateway';
import type { MetaClient } from '@/server/whatsapp/meta-client';
import { DEFAULT_FLOW_SETTINGS } from '@/server/recovery/settings';
import { runTick, TICK_LOCK_KEY } from './run-tick';

const NOW = new Date('2026-12-14T12:00:00Z');
const DAY = 86_400_000;

async function seedMerchant(id: string, over: { licenceActive?: boolean; licenceCheckedAt?: Date | null; lastCaptureAt?: Date | null; enabled?: boolean } = {}) {
  await prisma.merchant.create({
    data: {
      id,
      authorizedAppId: `app-${id}`,
      storeName: id,
      licenceActive: over.licenceActive ?? true,
      licenceCheckedAt: over.licenceCheckedAt === undefined ? NOW : over.licenceCheckedAt,
      lastCaptureAt: over.lastCaptureAt ?? null,
    },
  });
  await prisma.flowSettings.create({
    data: { merchantId: id, enabled: over.enabled ?? true, settingsJson: DEFAULT_FLOW_SETTINGS as object },
  });
}

const cart = (id: string): AbandonedCart =>
  ({
    id,
    customerId: 'c1',
    totalPrice: 200,
    currencyCode: 'TRY',
    lastActivityDate: new Date(NOW.getTime() - 3_600_000),
    itemNames: ['Kazak'],
    itemCount: 1,
  }) as unknown as AbandonedCart;

function fakeGateway(carts: AbandonedCart[] = []) {
  return {
    listAbandonedCarts: vi.fn(async () => ({ carts, hasNext: false })),
    listRecoveredCartIds: vi.fn(async () => []),
    getCustomer: vi.fn(async () => ({ id: 'c1', firstName: 'Ayşe', phone: '05321234567', smsSubscriptionStatus: 'SUBSCRIBED' })),
    getLicenceActive: vi.fn(async () => false),
  };
}

function makeDeps(gateways: Record<string, ReturnType<typeof fakeGateway> | Error>) {
  return {
    now: () => NOW,
    gatewayFor: async (merchantId: string) => {
      const gw = gateways[merchantId];
      if (!gw) throw new Error(`no gateway for ${merchantId}`);
      if (gw instanceof Error) throw gw;
      return gw as unknown as IkasGateway;
    },
    metaFor: async () => null as MetaClient | null,
  };
}

describe('runTick', () => {
  beforeEach(async () => {
    await resetDb();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('continues with other merchants when one gateway throws', async () => {
    await seedMerchant('bad');
    await seedMerchant('good');
    const good = fakeGateway([cart('chk1')]);

    const result = await runTick(makeDeps({ bad: new Error('token expired'), good }));

    expect(result.locked).toBe(true);
    expect(result.merchants).toBe(2);
    expect(result.captureErrors).toBe(1);
    expect(result.send).not.toBeNull();
    expect(await prisma.recoveryCart.count({ where: { merchantId: 'good', status: 'TRACKING' } })).toBe(1);
    expect(await prisma.recoveryCart.count({ where: { merchantId: 'bad' } })).toBe(0);
  });

  it('does nothing when the advisory lock is held', async () => {
    await seedMerchant('m1');
    const gw = fakeGateway([cart('chk1')]);
    const holder = new Client({ connectionString: process.env.DATABASE_URL });
    await holder.connect();
    try {
      await holder.query('SELECT pg_advisory_lock($1)', [TICK_LOCK_KEY]);
      const result = await runTick(makeDeps({ m1: gw }));
      expect(result).toEqual({ locked: false, merchants: 0, captureErrors: 0, send: null, anonymized: 0 });
      expect(gw.listAbandonedCarts).not.toHaveBeenCalled();
    } finally {
      await holder.end();
    }
    // lock released with the holder's session: the next tick runs
    expect((await runTick(makeDeps({ m1: gw }))).locked).toBe(true);
  });

  it('skips capture for an inactive licence or a disabled flow', async () => {
    await seedMerchant('inactive', { licenceActive: false });
    await seedMerchant('disabled', { enabled: false });
    await seedMerchant('uninstalled');
    await prisma.merchant.update({ where: { id: 'uninstalled' }, data: { uninstalledAt: NOW } });
    const gateways = { inactive: fakeGateway([cart('a')]), disabled: fakeGateway([cart('b')]), uninstalled: fakeGateway([cart('c')]) };

    const result = await runTick(makeDeps(gateways));

    expect(result.merchants).toBe(2);
    expect(result.captureErrors).toBe(0);
    for (const gw of Object.values(gateways)) expect(gw.listAbandonedCarts).not.toHaveBeenCalled();
    expect(await prisma.recoveryCart.count()).toBe(0);
  });

  it('refreshes a stale licence and only captures when it turns out active', async () => {
    const stale = new Date(NOW.getTime() - 7 * 3_600_000);
    await seedMerchant('m1', { licenceActive: true, licenceCheckedAt: stale });
    const gw = fakeGateway([cart('chk1')]); // getLicenceActive -> false

    await runTick(makeDeps({ m1: gw }));

    expect(gw.getLicenceActive).toHaveBeenCalledOnce();
    expect(gw.listAbandonedCarts).not.toHaveBeenCalled();
    expect((await prisma.merchant.findUniqueOrThrow({ where: { id: 'm1' } })).licenceActive).toBe(false);
  });

  it('does not touch ikas for a merchant whose capture is not due and licence is fresh', async () => {
    await seedMerchant('m1', { lastCaptureAt: new Date(NOW.getTime() - 60_000) });
    const gw = fakeGateway([cart('chk1')]);
    await runTick(makeDeps({ m1: gw }));
    expect(gw.listAbandonedCarts).not.toHaveBeenCalled();
  });

  it('retries unsynced opt-outs only when capture is due, regardless of the flow switch', async () => {
    await seedMerchant('due', { enabled: false });
    await seedMerchant('notdue', { enabled: false, lastCaptureAt: new Date(NOW.getTime() - 60_000) });
    for (const merchantId of ['due', 'notdue']) {
      await prisma.optOut.create({ data: { merchantId, phone: '+905321234567', customerId: 'c1', source: 'TEXT' } });
    }
    const gateways = {
      due: { ...fakeGateway(), setSmsUnsubscribed: vi.fn(async () => undefined) },
      notdue: { ...fakeGateway(), setSmsUnsubscribed: vi.fn(async () => undefined) },
    };

    await runTick(makeDeps(gateways));

    expect(gateways.due.setSmsUnsubscribed).toHaveBeenCalledWith('c1');
    expect(gateways.notdue.setSmsUnsubscribed).not.toHaveBeenCalled();
    expect((await prisma.optOut.findFirstOrThrow({ where: { merchantId: 'due' } })).syncedToIkas).toBe(true);
  });

  it('runs retention once per day', async () => {
    const seedOld = (cartId: string) =>
      prisma.recoveryCart.create({
        data: {
          merchantId: 'm1',
          cartId,
          phone: '+905321234567',
          customerFirstName: 'Ayşe',
          totalPrice: '1.00',
          currencyCode: 'TRY',
          lastActivityDate: new Date(NOW.getTime() - 100 * DAY),
          status: 'EXPIRED',
        },
      });
    await seedOld('a');

    expect((await runTick(makeDeps({}))).anonymized).toBe(1);
    expect((await prisma.jobState.findUniqueOrThrow({ where: { key: 'retention:lastRun' } })).value).toBe('2026-12-14');

    await seedOld('b');
    expect((await runTick(makeDeps({}))).anonymized).toBe(0);
    expect((await prisma.recoveryCart.findFirstOrThrow({ where: { cartId: 'b' } })).anonymizedAt).toBeNull();

    const tomorrow = { ...makeDeps({}), now: () => new Date(NOW.getTime() + DAY) };
    expect((await runTick(tomorrow)).anonymized).toBe(1);
  });
});
