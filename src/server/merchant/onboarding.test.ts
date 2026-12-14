import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@/lib/prisma';
import { serverConfig } from '@/server/config';
import type { IkasGateway } from '@/server/ikas/gateway';
import { resetDb } from '../../../test/reset-db';
import { onMerchantAuthorized, refreshLicence, setLicenceFromPayment } from './onboarding';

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
    expect(gw.saveWebhooks).toHaveBeenCalledWith(`${serverConfig.deployUrl}/api/webhooks/ikas`, ['store/order/created']);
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

  it('setLicenceFromPayment maps statuses', async () => {
    const active = async () => (await prisma.merchant.findUniqueOrThrow({ where: { id: 'm1' } })).licenceActive;
    await setLicenceFromPayment('m1', 'PAID');
    expect(await active()).toBe(true);
    await setLicenceFromPayment('m1', 'WAITING_FOR_PAYMENT');
    expect(await active()).toBe(true);
    await setLicenceFromPayment('m1', 'PAYMENT_FAILED');
    expect(await active()).toBe(false);
    await setLicenceFromPayment('m1', 'WAITING_FOR_PAYMENT');
    expect(await active()).toBe(false);
  });

  it('setLicenceFromPayment ignores unknown merchants', async () => {
    await expect(setLicenceFromPayment('nope', 'PAID')).resolves.toBeUndefined();
  });
});
