import { describe, expect, it, vi } from 'vitest';

vi.mock('@/models/auth-token/manager', () => ({ AuthTokenManager: { get: vi.fn().mockResolvedValue(undefined) } }));

import { couponValidityPeriodFromHours, createIkasGateway, createIkasGatewayFromClient, IkasGatewayError, type IkasClientLike } from './gateway';

const ok = <T>(data: T) => ({ isSuccess: true, data });

function fakeClient(overrides: { queries?: Record<string, unknown>; mutations?: Record<string, unknown> } = {}): IkasClientLike {
  return { queries: { ...overrides.queries }, mutations: { ...overrides.mutations } } as unknown as IkasClientLike;
}

describe('couponValidityPeriodFromHours', () => {
  it('converts hours to days', () => {
    expect(couponValidityPeriodFromHours(48)).toBe(2);
    expect(couponValidityPeriodFromHours(36)).toBe(1.5);
  });
});

describe('createIkasGateway', () => {
  it('throws IkasGatewayError when no token is stored', async () => {
    await expect(createIkasGateway('app-1')).rejects.toBeInstanceOf(IkasGatewayError);
  });
});

describe('error handling', () => {
  it('wraps failed results without leaking the access token', async () => {
    const secret = 'secret-access-token-123';
    const failing = { isSuccess: false, error: 'boom', errors: [{ message: 'denied' }], accessToken: secret };
    const gateway = createIkasGatewayFromClient(fakeClient({ queries: { listCustomer: vi.fn().mockResolvedValue(failing) } }));
    const error = await gateway.getCustomer('c1').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(IkasGatewayError);
    expect((error as Error).message).toContain('listCustomer');
    expect((error as Error).message).not.toContain(secret);
  });
});

describe('listRecoveredCartIds', () => {
  it('chunks ids into pages of 50 and collects the recovered ones', async () => {
    const listAbandonedCheckouts = vi.fn().mockImplementation(async ({ id }: { id: { in: string[] } }) =>
      ok({ listAbandonedCheckouts: { hasNext: false, data: id.in.slice(0, 1).map((x) => ({ id: x })) } }),
    );
    const gateway = createIkasGatewayFromClient(fakeClient({ queries: { listAbandonedCheckouts } }));
    const ids = Array.from({ length: 120 }, (_, i) => `c${i}`);
    const result = await gateway.listRecoveredCartIds(ids);
    expect(listAbandonedCheckouts).toHaveBeenCalledTimes(3);
    expect(listAbandonedCheckouts.mock.calls.map((c) => c[0].id.in.length)).toEqual([50, 50, 20]);
    expect(result).toEqual(['c0', 'c50', 'c100']);
  });
  it('makes no call for an empty list', async () => {
    const listAbandonedCheckouts = vi.fn();
    const gateway = createIkasGatewayFromClient(fakeClient({ queries: { listAbandonedCheckouts } }));
    expect(await gateway.listRecoveredCartIds([])).toEqual([]);
    expect(listAbandonedCheckouts).not.toHaveBeenCalled();
  });
});

describe('getStorefrontUrl', () => {
  const gatewayFor = (storefronts: unknown) =>
    createIkasGatewayFromClient(fakeClient({ queries: { listStorefront: vi.fn().mockResolvedValue(ok({ listStorefront: storefronts })) } }));

  it('prefers the default domain and skips deleted ones', async () => {
    const gateway = gatewayFor([{ domains: [{ name: 'old.com', deleted: true, isDefault: true }, { name: 'a.com' }, { name: 'main.com', isDefault: true }] }]);
    expect(await gateway.getStorefrontUrl()).toBe('https://main.com');
  });
  it('falls back to the first live domain', async () => {
    expect(await gatewayFor([{ domains: [{ name: 'gone.com', deleted: true }, { name: 'a.com' }, { name: 'b.com' }] }]).getStorefrontUrl()).toBe('https://a.com');
  });
  it('returns null when there is no domain', async () => {
    expect(await gatewayFor([{ domains: [] }, { domains: null }]).getStorefrontUrl()).toBeNull();
  });
});

describe('getStoreName', () => {
  it('returns the merchant store name', async () => {
    const getMerchant = vi.fn().mockResolvedValue(ok({ getMerchant: { id: 'm1', storeName: 'magaza' } }));
    expect(await createIkasGatewayFromClient(fakeClient({ queries: { getMerchant } })).getStoreName()).toBe('magaza');
  });
  it('returns an empty string when ikas has no store name', async () => {
    const getMerchant = vi.fn().mockResolvedValue(ok({ getMerchant: { id: 'm1', storeName: null } }));
    expect(await createIkasGatewayFromClient(fakeClient({ queries: { getMerchant } })).getStoreName()).toBe('');
  });
});

describe('getLicenceActive', () => {
  const gatewayFor = (appSubscriptions: unknown) =>
    createIkasGatewayFromClient(fakeClient({ queries: { getMerchantLicence: vi.fn().mockResolvedValue(ok({ getMerchantLicence: { appSubscriptions } })) } }));

  it('is true for a non-deleted subscription of this app', async () => {
    expect(await gatewayFor([{ authorizedAppId: 'a1', deleted: false }]).getLicenceActive('a1')).toBe(true);
  });
  it('is false for deleted or other-app subscriptions', async () => {
    expect(await gatewayFor([{ authorizedAppId: 'a1', deleted: true }, { authorizedAppId: 'a2', deleted: false }]).getLicenceActive('a1')).toBe(false);
  });
});

describe('campaign and coupon calls', () => {
  it('sends validity on the campaign and no onlyUseCustomer', async () => {
    const createCampaign = vi.fn().mockResolvedValue(ok({ createCampaign: { id: 'camp-1' } }));
    const gateway = createIkasGatewayFromClient(fakeClient({ mutations: { createCampaign } }));
    expect(await gateway.createDiscountCampaign({ title: 'T', type: 'RATIO', value: 10, minCartTotal: null, validityHours: 48 })).toBe('camp-1');
    const input = createCampaign.mock.calls[0][0].input;
    expect(input.couponValidityPeriod).toBe(2);
    expect(input).not.toHaveProperty('onlyUseCustomer');
  });
});
