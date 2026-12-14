import { getParsedIkasWebhookData, validateIkasWebhookSignature, WebhookScope } from '@ikas/admin-api-client';
import type { IkasWebhook } from '@ikas/admin-api-client';
import { prisma } from '@/lib/prisma';
import { serverConfig } from '@/server/config';
import { handleAppDeleted, handleOrderCreated } from '@/server/recovery/recover';
import { NextRequest, NextResponse } from 'next/server';

// The SDK's IWebhookOrder typing is outdated; these fields were confirmed against the Admin API Order type.
type WebhookOrder = {
  id: string;
  checkoutId?: string | null;
  cartId?: string | null;
  customerId?: string | null;
  couponCode?: string | null;
  totalFinalPrice?: number | null;
  currencyCode?: string | null;
};

/**
 * ikas webhook receiver (public, authenticated by HMAC signature).
 * - store/order/created: marks the matching abandoned cart as recovered.
 * - store/app/deleted: removes secrets and personal data of the merchant.
 * Processing errors return 500 so ikas retries; unknown merchants and other scopes are a 200 no-op.
 */
export async function POST(request: NextRequest) {
  let clientSecret: string;
  try {
    clientSecret = serverConfig.clientSecret;
  } catch {
    console.error('[ikas-webhook] CLIENT_SECRET is not configured');
    return NextResponse.json({ error: 'Webhook not configured' }, { status: 500 });
  }

  let webhook: IkasWebhook;
  try {
    webhook = (await request.json()) as IkasWebhook;
  } catch {
    return NextResponse.json({ error: 'Invalid body' }, { status: 400 });
  }

  if (typeof webhook?.data !== 'string' || typeof webhook.signature !== 'string') {
    return NextResponse.json({ error: 'invalid signature' }, { status: 401 });
  }
  if (!validateIkasWebhookSignature(webhook, clientSecret)) {
    return NextResponse.json({ error: 'invalid signature' }, { status: 401 });
  }

  try {
    const merchant = await prisma.merchant.findUnique({ where: { id: String(webhook.merchantId) } });
    if (!merchant) return NextResponse.json({ success: true });

    const now = new Date();
    if (webhook.scope === WebhookScope.ORDER_CREATED) {
      const order = getParsedIkasWebhookData(webhook, clientSecret) as WebhookOrder;
      if (!order.id) {
        console.warn('[ikas-webhook] order/created without order id; ignored');
        return NextResponse.json({ success: true });
      }
      // RecoveryCart.cartId holds the ikas checkout id; fall back to the cart id if the payload has no checkoutId.
      await handleOrderCreated(
        merchant.id,
        {
          id: order.id,
          cartId: order.checkoutId ?? order.cartId ?? null,
          customerId: order.customerId ?? null,
          couponCode: order.couponCode ?? null,
          totalFinalPrice: order.totalFinalPrice ?? 0,
          currencyCode: order.currencyCode ?? null,
        },
        now,
      );
    } else if (webhook.scope === WebhookScope.APP_DELETED) {
      await handleAppDeleted(merchant.id, now);
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('[ikas-webhook] processing failed:', error instanceof Error ? error.message : 'unknown error');
    return NextResponse.json({ error: 'Webhook processing failed' }, { status: 500 });
  }
}
