import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { createIkasGateway, type IkasGateway } from '@/server/ikas/gateway';
import { applyOptOut, applyStatusUpdate, isOptOutMessage } from '@/server/recovery/opt-out';
import { getAppSecretForConnectionKey, getMetaClientForMerchant, markWebhookSigned } from '@/server/whatsapp/connection';
import { parseMetaWebhook, verifyMetaSignature } from '@/server/whatsapp/webhook';

type Ctx = { params: Promise<{ connectionKey: string }> };

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/** Meta webhook verification handshake. Unknown connectionKey: 404; wrong token: 403. */
export async function GET(request: NextRequest, { params }: Ctx) {
  const { connectionKey } = await params;
  const row = await prisma.whatsAppConnection.findUnique({ where: { connectionKey } });
  if (!row) return new NextResponse('Not found', { status: 404 });

  const q = request.nextUrl.searchParams;
  const token = q.get('hub.verify_token');
  const challenge = q.get('hub.challenge');
  if (q.get('hub.mode') !== 'subscribe' || token === null || challenge === null || !safeEqual(token, row.verifyToken)) {
    return new NextResponse('Forbidden', { status: 403 });
  }
  await prisma.whatsAppConnection.update({ where: { id: row.id }, data: { webhookVerifiedAt: new Date() } });
  return new NextResponse(challenge, { status: 200, headers: { 'Content-Type': 'text/plain' } });
}

/**
 * Meta webhook receiver (public, authenticated by the X-Hub-Signature-256 HMAC with the merchant's App Secret).
 * The connection row is looked up first (unknown key: 404), then its secret (missing/undecryptable: 401).
 * Processing errors return 500 so Meta retries; all handlers are idempotent.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { connectionKey } = await params;
  const row = await prisma.whatsAppConnection.findUnique({ where: { connectionKey }, select: { merchantId: true } });
  if (!row) return new NextResponse('Not found', { status: 404 });

  const secretInfo = await getAppSecretForConnectionKey(connectionKey);
  const rawBody = await request.text();
  if (
    !secretInfo?.appSecret ||
    !verifyMetaSignature(rawBody, request.headers.get('x-hub-signature-256'), secretInfo.appSecret)
  ) {
    return NextResponse.json({ error: 'invalid signature' }, { status: 401 });
  }
  // Proof that opt-out replies can be authenticated; the flow cannot be enabled before this.
  await markWebhookSigned(connectionKey, new Date());

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'Invalid body' }, { status: 400 });
  }

  const { merchantId } = row;
  let failed = false;
  let clients: { gw: IkasGateway | null; meta: Awaited<ReturnType<typeof getMetaClientForMerchant>> } | null = null;

  let events: ReturnType<typeof parseMetaWebhook> = [];
  try {
    events = parseMetaWebhook(body);
  } catch {
    // Correctly signed but malformed: acknowledge so Meta does not retry it forever.
    console.error('[whatsapp-webhook] payload could not be parsed; ignored');
  }

  for (const ev of events) {
    try {
      if (ev.kind === 'status') {
        await applyStatusUpdate(merchantId, ev);
        continue;
      }
      const { optOut, source } = isOptOutMessage(ev);
      if (!optOut || !source) continue;
      if (!clients) {
        const merchant = await prisma.merchant.findUnique({ where: { id: merchantId } });
        let gw: IkasGateway | null = null;
        if (merchant) {
          try {
            gw = await createIkasGateway(merchant.authorizedAppId);
          } catch {
            console.error('[whatsapp-webhook] ikas gateway unavailable; consent sync deferred');
          }
        }
        let meta: Awaited<ReturnType<typeof getMetaClientForMerchant>> = null;
        try {
          meta = await getMetaClientForMerchant(merchantId);
        } catch {
          console.error('[whatsapp-webhook] meta client unavailable; confirmation skipped');
        }
        clients = { gw, meta };
      }
      await applyOptOut({ merchantId, phone: ev.from, source, gw: clients.gw, meta: clients.meta });
    } catch (error) {
      failed = true;
      console.error('[whatsapp-webhook] event processing failed:', error instanceof Error ? error.message : 'unknown error');
    }
  }
  return failed
    ? NextResponse.json({ error: 'Webhook processing failed' }, { status: 500 })
    : NextResponse.json({ success: true });
}
