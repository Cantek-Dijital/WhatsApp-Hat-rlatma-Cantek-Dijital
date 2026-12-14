import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { resetDb } from '../../../../../test/reset-db';
import { authenticate, type AuthDeps, type PanelUser } from './route-helpers';

const USER: PanelUser = { merchantId: 'm1', authorizedAppId: 'app1' };
const request = () => new NextRequest('http://localhost/api/ikas/recovery/overview');

async function seedToken(authorizedAppId = 'app1', merchantId = 'm1') {
  await prisma.authToken.create({
    data: {
      id: authorizedAppId, authorizedAppId, merchantId, accessToken: 'at', tokenType: 'bearer', expiresIn: 3600,
      expireDate: new Date(Date.now() + 3_600_000), refreshToken: 'rt',
    },
  });
}

function deps(over: Partial<AuthDeps> = {}): AuthDeps {
  return {
    getUser: () => USER,
    onboard: vi.fn(async () => {
      await prisma.merchant.create({ data: { id: 'm1', authorizedAppId: 'app1', storeName: 's' } });
    }),
    ...over,
  };
}

beforeEach(async () => {
  await resetDb();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('authenticate', () => {
  it('returns 401 without a valid JWT', async () => {
    const res = await authenticate(request(), deps({ getUser: () => null }));
    expect(res.response?.status).toBe(401);
  });

  it('returns 401 when the store has no ikas auth token', async () => {
    await prisma.merchant.create({ data: { id: 'm1', authorizedAppId: 'app1', storeName: 's' } });
    const d = deps();
    const res = await authenticate(request(), d);
    expect(res.response?.status).toBe(401);
    expect(d.onboard).not.toHaveBeenCalled();
  });

  it('returns 401 when the auth token belongs to another merchant', async () => {
    await seedToken('app1', 'other');
    await prisma.merchant.create({ data: { id: 'm1', authorizedAppId: 'app1', storeName: 's' } });
    expect((await authenticate(request(), deps())).response?.status).toBe(401);
  });

  it('returns the user when token and merchant exist, without onboarding', async () => {
    await seedToken();
    await prisma.merchant.create({ data: { id: 'm1', authorizedAppId: 'app1', storeName: 's' } });
    const d = deps();
    const res = await authenticate(request(), d);
    expect(res.user).toEqual(USER);
    expect(d.onboard).not.toHaveBeenCalled();
  });

  it('onboards lazily, once, when the merchant row is missing', async () => {
    await seedToken();
    const d = deps();
    const [a, b] = await Promise.all([authenticate(request(), d), authenticate(request(), d)]);
    expect(a.user).toEqual(USER);
    expect(b.user).toEqual(USER);
    expect(d.onboard).toHaveBeenCalledTimes(1);
    expect(d.onboard).toHaveBeenCalledWith(USER);
  });

  it('onboards again when the merchant was marked uninstalled (failed reinstall onboarding)', async () => {
    await seedToken();
    await prisma.merchant.create({ data: { id: 'm1', authorizedAppId: 'app1', storeName: 's', uninstalledAt: new Date() } });
    const onboard = vi.fn(async () => {
      await prisma.merchant.update({ where: { id: 'm1' }, data: { uninstalledAt: null } });
    });
    expect((await authenticate(request(), deps({ onboard }))).user).toEqual(USER);
    expect(onboard).toHaveBeenCalledTimes(1);
  });

  it('returns 503 with a generic message when lazy onboarding fails', async () => {
    await seedToken();
    const onboard = vi.fn(async () => {
      throw new Error('ikas down: secret-detail');
    });
    const res = await authenticate(request(), deps({ onboard }));
    expect(res.response?.status).toBe(503);
    const body = await res.response?.json();
    expect(JSON.stringify(body)).not.toContain('secret-detail');
    expect(onboard).toHaveBeenCalledTimes(1);
  });
});
