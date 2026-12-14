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

async function seedMerchant(
  id: string,
  over: { licenceActive?: boolean; licenceCheckedAt?: Date | null; lastCaptureAt?: Date | null; enabled?: boolean; webhooksRegisteredAt?: Date | null } = {},
) {
  await prisma.merchant.create({
    data: {
      id,
      authorizedAppId: `app-${id}`,
      storeName: id,
      licenceActive: over.licenceActive ?? true,
      licenceCheckedAt: over.licenceCheckedAt === undefined ? NOW : over.licenceCheckedAt,
      lastCaptureAt: over.lastCaptureAt ?? null,
      webhooksRegisteredAt: over.webhooksRegisteredAt === undefined ? NOW : over.webhooksRegisteredAt,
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
    saveWebhooks: vi.fn<(endpoint: string, scopes: string[]) => Promise<void>>(async () => undefined),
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

  it('keeps capturing while a failing licence refresh is throttled to once per hour', async () => {
    await seedMerchant('m1', { licenceCheckedAt: new Date(NOW.getTime() - 7 * 3_600_000) });
    const gw = fakeGateway([cart('chk1')]);
    gw.getLicenceActive.mockRejectedValue(new Error('token revoked'));
    const at = (ms: number) => ({ ...makeDeps({ m1: gw }), now: () => new Date(NOW.getTime() + ms) });

    expect((await runTick(at(0))).captureErrors).toBe(1);
    expect(await prisma.recoveryCart.count({ where: { merchantId: 'm1', status: 'TRACKING' } })).toBe(1);

    // +1 min: refresh throttled (no new error), capture still runs (not due yet at 1 min, so force it due)
    await prisma.merchant.update({ where: { id: 'm1' }, data: { lastCaptureAt: null } });
    await prisma.recoveryCart.deleteMany();
    expect((await runTick(at(60_000))).captureErrors).toBe(0);
    expect(await prisma.recoveryCart.count({ where: { merchantId: 'm1', status: 'TRACKING' } })).toBe(1);

    await runTick(at(5 * 60_000));
    expect(gw.getLicenceActive).toHaveBeenCalledTimes(1);

    await runTick(at(61 * 60_000));
    expect(gw.getLicenceActive).toHaveBeenCalledTimes(2);
  });

  it('does not touch ikas for a merchant whose capture is not due and licence is fresh', async () => {
    await seedMerchant('m1', { lastCaptureAt: new Date(NOW.getTime() - 60_000) });
    const gw = fakeGateway([cart('chk1')]);
    await runTick(makeDeps({ m1: gw }));
    expect(gw.listAbandonedCarts).not.toHaveBeenCalled();
  });

  it('never creates a gateway for an inactive merchant without unsynced opt-outs', async () => {
    await seedMerchant('inactive', { licenceActive: false, licenceCheckedAt: NOW });
    await seedMerchant('disabled', { enabled: false, licenceCheckedAt: NOW });
    await prisma.optOut.create({ data: { merchantId: 'disabled', phone: '+905321234567', source: 'TEXT', syncedToIkas: true } });
    const gatewayFor = vi.fn(async () => fakeGateway() as unknown as IkasGateway);

    const result = await runTick({ ...makeDeps({}), gatewayFor });

    expect(gatewayFor).not.toHaveBeenCalled();
    expect(result.captureErrors).toBe(0);
  });

  it('retries unsynced opt-outs regardless of the flow switch, at most once per capture interval', async () => {
    await seedMerchant('m1', { enabled: false });
    await prisma.optOut.create({ data: { merchantId: 'm1', phone: '+905321234567', customerId: 'c1', source: 'TEXT' } });
    const gw = { ...fakeGateway(), setSmsUnsubscribed: vi.fn<() => Promise<void>>(async () => {
      throw new Error('ikas down');
    }) };

    await runTick(makeDeps({ m1: gw }));
    expect(gw.setSmsUnsubscribed).toHaveBeenCalledTimes(1);

    // one minute later: throttled even though the sync failed
    const soon = { ...makeDeps({ m1: gw }), now: () => new Date(NOW.getTime() + 60_000) };
    await runTick(soon);
    expect(gw.setSmsUnsubscribed).toHaveBeenCalledTimes(1);

    // a capture interval later: retried, and now it succeeds
    gw.setSmsUnsubscribed.mockImplementation(async () => undefined);
    const later = { ...makeDeps({ m1: gw }), now: () => new Date(NOW.getTime() + 5 * 60_000) };
    await runTick(later);
    expect(gw.setSmsUnsubscribed).toHaveBeenCalledTimes(2);
    expect((await prisma.optOut.findFirstOrThrow({ where: { merchantId: 'm1' } })).syncedToIkas).toBe(true);
  });

  it('registers missing ikas webhooks', async () => {
    await seedMerchant('m1', { webhooksRegisteredAt: null });
    const gw = fakeGateway();
    await runTick(makeDeps({ m1: gw }));
    expect(gw.saveWebhooks).toHaveBeenCalledWith(expect.stringContaining('/api/webhooks/ikas'), ['store/order/created', 'store/app/deleted']);
    expect((await prisma.merchant.findUniqueOrThrow({ where: { id: 'm1' } })).webhooksRegisteredAt).toEqual(NOW);
  });

  it('keeps capturing while a failing webhook registration is retried at most every 15 minutes', async () => {
    await seedMerchant('m1', { webhooksRegisteredAt: null });
    const gw = fakeGateway([cart('chk1')]);
    gw.saveWebhooks.mockRejectedValue(new Error('ikas down'));
    const at = (ms: number) => ({ ...makeDeps({ m1: gw }), now: () => new Date(NOW.getTime() + ms) });

    expect((await runTick(at(0))).captureErrors).toBe(1);
    expect(await prisma.recoveryCart.count({ where: { merchantId: 'm1', status: 'TRACKING' } })).toBe(1);
    const calls = gw.saveWebhooks.mock.calls.length;

    await runTick(at(5 * 60_000));
    expect(gw.saveWebhooks.mock.calls.length).toBe(calls);

    gw.saveWebhooks.mockResolvedValue(undefined);
    await runTick(at(15 * 60_000));
    expect(gw.saveWebhooks.mock.calls.length).toBeGreaterThan(calls);
    expect((await prisma.merchant.findUniqueOrThrow({ where: { id: 'm1' } })).webhooksRegisteredAt).not.toBeNull();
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
