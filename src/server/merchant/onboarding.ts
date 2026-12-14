import { prisma } from '@/lib/prisma';
import { serverConfig } from '@/server/config';
import type { IkasGateway } from '@/server/ikas/gateway';

export async function onMerchantAuthorized(
  args: { merchantId: string; authorizedAppId: string; storeName: string },
  gw: IkasGateway,
): Promise<void> {
  const { merchantId, authorizedAppId, storeName } = args;

  let storefrontUrl: string | null = null;
  try {
    storefrontUrl = await gw.getStorefrontUrl();
  } catch (error) {
    console.error('[onboarding] storefront lookup failed:', error instanceof Error ? error.message : 'unknown error');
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
    await gw.saveWebhooks(`${serverConfig.deployUrl}/api/webhooks/ikas`, ['store/order/created']);
  } catch (error) {
    console.error('[onboarding] webhook registration failed:', error instanceof Error ? error.message : 'unknown error');
  }

  try {
    await refreshLicence(merchantId, gw);
  } catch (error) {
    console.error('[onboarding] licence refresh failed:', error instanceof Error ? error.message : 'unknown error');
  }
}

export async function refreshLicence(merchantId: string, gw: IkasGateway): Promise<boolean> {
  const merchant = await prisma.merchant.findUniqueOrThrow({ where: { id: merchantId } });
  const active = await gw.getLicenceActive(merchant.authorizedAppId);
  await prisma.merchant.update({
    where: { id: merchantId },
    data: { licenceActive: active, licenceCheckedAt: new Date() },
  });
  return active;
}

/** PAID -> active, PAYMENT_FAILED -> inactive, anything else leaves the licence unchanged. */
export async function setLicenceFromPayment(merchantId: string, paymentStatus: string): Promise<void> {
  if (paymentStatus !== 'PAID' && paymentStatus !== 'PAYMENT_FAILED') return;
  await prisma.merchant.updateMany({
    where: { id: merchantId },
    data: { licenceActive: paymentStatus === 'PAID', licenceCheckedAt: new Date() },
  });
}
