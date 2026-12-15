import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@/lib/prisma';
import { serverConfig } from '@/server/config';
import type { IkasGateway } from '@/server/ikas/gateway';
import { resetDb } from '../../../test/reset-db';
import { IKAS_WEBHOOK_SCOPES, onMerchantAuthorized, refreshLicence, registerIkasWebhooks } from './onboarding';

function fakeGateway(overrides: Partial<IkasGateway> = {}): IkasGateway {
  return {
    listAbandonedCarts: vi.fn(),
    listRecoveredCartIds: vi.fn(),
    getCustomer: vi.fn(),
    setSmsUnsubscribed: vi.fn(),
    createDiscountCampaign: vi.fn(),
    addCustomerCoupon: vi.fn(),
    getStorefrontUrl: vi.fn(async () => 'https://magaza.example.com'),
    saveWebhooks: vi.fn(async () => undefined),
    getLicenceActive: vi.fn(async () => true),
    ...overrides,
  } as IkasGateway;
}

beforeEach(resetDb);

describe('onMerchantAuthorized', () => {
  it('upserts without duplicates, updates storeName and registers the order webhook', async () => {
    const gw = fakeGateway();
    await onMerchantAuthorized({ merchantId: 'm1', authorizedAppId: 'a1', storeName: 'eski' }, gw);
    await onMerchantAuthorized({ merchantId: 'm1', authorizedAppId: 'a1', storeName: 'yeni' }, gw);

    const rows = await prisma.merchant.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: 'm1',
      storeName: 'yeni',
      storefrontUrl: 'https://magaza.example.com',
      licenceActive: true,
      uninstalledAt: null,
    });
    expect(rows[0].licenceCheckedAt).not.toBeNull();
    expect(gw.saveWebhooks).toHaveBeenCalledWith(`${serverConfig.deployUrl}/api/webhooks/ikas`, [
      'store/order/created',
      'store/app/deleted',
    ]);
    expect(rows[0].webhooksRegisteredAt).not.toBeNull();
  });

  it('clears uninstalledAt on reinstall', async () => {
    await prisma.merchant.create({
      data: { id: 'm1', authorizedAppId: 'a1', storeName: 's', uninstalledAt: new Date() },
    });
    await onMerchantAuthorized({ merchantId: 'm1', authorizedAppId: 'a1', storeName: 's' }, fakeGateway());
    expect((await prisma.merchant.findUniqueOrThrow({ where: { id: 'm1' } })).uninstalledAt).toBeNull();
  });

  it('still registers the merchant and refreshes the licence when saveWebhooks throws', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const gw = fakeGateway({ saveWebhooks: vi.fn(async () => { throw new Error('boom'); }) });
    await onMerchantAuthorized({ merchantId: 'm1', authorizedAppId: 'a1', storeName: 's' }, gw);
    const row = await prisma.merchant.findUniqueOrThrow({ where: { id: 'm1' } });
    expect(row.licenceActive).toBe(true);
    expect(row.webhooksRegisteredAt).toBeNull();
    spy.mockRestore();
  });
});

describe('registerIkasWebhooks', () => {
  const endpoint = `${serverConfig.deployUrl}/api/webhooks/ikas`;
  beforeEach(async () => {
    await prisma.merchant.create({ data: { id: 'm1', authorizedAppId: 'a1', storeName: 's' } });
  });

  it('registers order/created and app/deleted and records the time', async () => {
    const gw = fakeGateway();
    const now = new Date('2026-12-14T12:00:00Z');
    expect(await registerIkasWebhooks('m1', gw, now)).toBe(true);
    expect(IKAS_WEBHOOK_SCOPES).toEqual(['store/order/created', 'store/app/deleted']);
    expect(gw.saveWebhooks).toHaveBeenCalledTimes(1);
    expect(gw.saveWebhooks).toHaveBeenCalledWith(endpoint, ['store/order/created', 'store/app/deleted']);
    expect((await prisma.merchant.findUniqueOrThrow({ where: { id: 'm1' } })).webhooksRegisteredAt).toEqual(now);
  });

  it('falls back to order/created only when the full set is rejected, and logs it', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const saveWebhooks = vi.fn(async (_endpoint: string, scopes: string[]) => {
      if (scopes.length > 1) throw new Error('scope not allowed');
    });
    const gw = fakeGateway({ saveWebhooks });
    expect(await registerIkasWebhooks('m1', gw, new Date())).toBe(true);
    expect(saveWebhooks).toHaveBeenNthCalledWith(2, endpoint, ['store/order/created']);
    expect(spy).toHaveBeenCalled();
    expect((await prisma.merchant.findUniqueOrThrow({ where: { id: 'm1' } })).webhooksRegisteredAt).not.toBeNull();
    spy.mockRestore();
  });

  it('throws and leaves webhooksRegisteredAt empty when both attempts fail', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const gw = fakeGateway({ saveWebhooks: vi.fn(async () => { throw new Error('ikas down'); }) });
    await expect(registerIkasWebhooks('m1', gw, new Date())).rejects.toThrow('ikas down');
    expect((await prisma.merchant.findUniqueOrThrow({ where: { id: 'm1' } })).webhooksRegisteredAt).toBeNull();
    spy.mockRestore();
  });
});

describe('licence', () => {
  beforeEach(async () => {
    await prisma.merchant.create({ data: { id: 'm1', authorizedAppId: 'a1', storeName: 's' } });
  });

  it('refreshLicence stores the gateway answer', async () => {
    const gw = fakeGateway({ getLicenceActive: vi.fn(async () => false) });
    expect(await refreshLicence('m1', gw)).toBe(false);
    const row = await prisma.merchant.findUniqueOrThrow({ where: { id: 'm1' } });
    expect(row.licenceActive).toBe(false);
    expect(row.licenceCheckedAt).not.toBeNull();
    expect(gw.getLicenceActive).toHaveBeenCalledWith('a1');
  });

  it('treats a store listed in LICENCE_BYPASS_STORES as licensed', async () => {
    vi.stubEnv('LICENCE_BYPASS_STORES', 's');
    try {
      const gw = fakeGateway({ getLicenceActive: vi.fn(async () => false) });
      expect(await refreshLicence('m1', gw)).toBe(true);
      expect((await prisma.merchant.findUniqueOrThrow({ where: { id: 'm1' } })).licenceActive).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
