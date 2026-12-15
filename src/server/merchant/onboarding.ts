import { WebhookScope } from '@ikas/admin-api-client';
import { prisma } from '@/lib/prisma';
import { serverConfig } from '@/server/config';
import type { IkasGateway } from '@/server/ikas/gateway';
import { isLicenceBypassed } from './licence-bypass';

export const IKAS_WEBHOOK_SCOPES: string[] = [WebhookScope.ORDER_CREATED, WebhookScope.APP_DELETED];

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : 'unknown error';
}

/**
 * Registers order/created (stops reminders after a purchase) and app/deleted (uninstall cleanup).
 * If ikas rejects the full set, order/created alone is registered so reminders still stop after an order.
 * Records webhooksRegisteredAt on success; throws when nothing could be registered.
 */
export async function registerIkasWebhooks(merchantId: string, gw: IkasGateway, now: Date): Promise<boolean> {
  const endpoint = `${serverConfig.deployUrl}/api/webhooks/ikas`;
  try {
    await gw.saveWebhooks(endpoint, IKAS_WEBHOOK_SCOPES);
  } catch (error) {
    console.error('[onboarding] full webhook set rejected; registering store/order/created only:', describeError(error));
    await gw.saveWebhooks(endpoint, [WebhookScope.ORDER_CREATED]);
  }
  await prisma.merchant.update({ where: { id: merchantId }, data: { webhooksRegisteredAt: now } });
  return true;
}

export async function onMerchantAuthorized(
  args: { merchantId: string; authorizedAppId: string; storeName: string },
  gw: IkasGateway,
): Promise<void> {
  const { merchantId, authorizedAppId, storeName } = args;

  let storefrontUrl: string | null = null;
  try {
    storefrontUrl = await gw.getStorefrontUrl();
  } catch (error) {
    console.error('[onboarding] storefront lookup failed:', describeError(error));
  }

  await prisma.merchant.upsert({
    where: { id: merchantId },
    create: { id: merchantId, authorizedAppId, storeName, storefrontUrl, uninstalledAt: null },
    update: {
      authorizedAppId,
      storeName,
      uninstalledAt: null,
      ...(storefrontUrl ? { storefrontUrl } : {}),
    },
  });

  try {
    await registerIkasWebhooks(merchantId, gw, new Date());
  } catch (error) {
    // The tick retries while webhooksRegisteredAt is empty.
    console.error('[onboarding] webhook registration failed:', describeError(error));
  }

  try {
    await refreshLicence(merchantId, gw);
  } catch (error) {
    console.error('[onboarding] licence refresh failed:', describeError(error));
  }
}

export async function refreshLicence(merchantId: string, gw: IkasGateway): Promise<boolean> {
  const merchant = await prisma.merchant.findUniqueOrThrow({ where: { id: merchantId } });
  const active = isLicenceBypassed(merchant.storeName) || (await gw.getLicenceActive(merchant.authorizedAppId));
  await prisma.merchant.update({
    where: { id: merchantId },
    data: { licenceActive: active, licenceCheckedAt: new Date() },
  });
  return active;
}
