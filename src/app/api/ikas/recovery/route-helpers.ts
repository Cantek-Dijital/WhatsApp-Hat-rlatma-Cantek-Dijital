import { NextResponse, type NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getUserFromRequest } from '@/lib/auth-helpers';
import { AuthTokenManager } from '@/models/auth-token/manager';
import { createIkasGateway } from '@/server/ikas/gateway';
import { onMerchantAuthorized } from '@/server/merchant/onboarding';

export type PanelUser = { merchantId: string; authorizedAppId: string };

export function ok<T>(data: T) {
  return NextResponse.json({ data });
}

export function fail(statusCode: number, message: string, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: { statusCode, message, ...extra } }, { status: statusCode });
}

export function serverError(context: string, error: unknown, message = 'İşlem tamamlanamadı') {
  // Log only the message: error objects could carry request details.
  console.error(`[recovery] ${context}:`, error instanceof Error ? error.message : 'unknown error');
  return fail(500, message);
}

export type AuthDeps = {
  getUser(request: NextRequest): PanelUser | null;
  /** Registers the merchant (row, webhooks, licence) as the OAuth callback does. */
  onboard(user: PanelUser): Promise<void>;
};

async function onboardFromIkas(user: PanelUser): Promise<void> {
  const gw = await createIkasGateway(user.authorizedAppId);
  const storeName = await gw.getStoreName();
  await onMerchantAuthorized({ merchantId: user.merchantId, authorizedAppId: user.authorizedAppId, storeName }, gw);
}

const defaultDeps: AuthDeps = { getUser: getUserFromRequest, onboard: onboardFromIkas };

// The panel loads several endpoints at once; concurrent requests of one store share a single onboarding attempt.
const onboarding = new Map<string, Promise<void>>();

function onboardOnce(user: PanelUser, deps: AuthDeps): Promise<void> {
  let pending = onboarding.get(user.merchantId);
  if (!pending) {
    pending = deps.onboard(user).finally(() => onboarding.delete(user.merchantId));
    onboarding.set(user.merchantId, pending);
  }
  return pending;
}

async function isRegistered(merchantId: string): Promise<boolean> {
  const merchant = await prisma.merchant.findUnique({ where: { id: merchantId }, select: { uninstalledAt: true } });
  return merchant !== null && merchant.uninstalledAt === null;
}

/**
 * Panel route guard. merchantId comes only from the verified JWT; the store must also hold an ikas auth token.
 * If onboarding failed in the OAuth callback (no merchant row, or still marked uninstalled after a reinstall),
 * it is retried here once; if that fails too the route answers 503.
 */
export async function authenticate(
  request: NextRequest,
  deps: AuthDeps = defaultDeps,
): Promise<{ user: PanelUser; response?: undefined } | { user?: undefined; response: NextResponse }> {
  const user = deps.getUser(request);
  if (!user) return { response: fail(401, 'Unauthorized') };
  try {
    const token = await AuthTokenManager.get(user.authorizedAppId);
    if (!token || token.deleted || token.merchantId !== user.merchantId) return { response: fail(401, 'Unauthorized') };

    if (!(await isRegistered(user.merchantId))) {
      try {
        await onboardOnce(user, deps);
      } catch (error) {
        console.error('[recovery] lazy onboarding failed:', error instanceof Error ? error.message : 'unknown error');
      }
      if (!(await isRegistered(user.merchantId))) {
        return { response: fail(503, 'Mağaza kaydı henüz tamamlanamadı. Lütfen birkaç dakika sonra tekrar deneyin.') };
      }
    }
    return { user };
  } catch (error) {
    return { response: serverError('authenticate', error) };
  }
}
