import { prisma } from '@/lib/prisma';
import type { IkasGateway } from '@/server/ikas/gateway';
import { maskPhone, normalizePhone } from '@/server/phone';
import type { MetaClient } from '@/server/whatsapp/meta-client';

const OPT_OUT_PAYLOAD = 'OPT_OUT';
const STOP_WORDS = new Set(['dur', 'stop', 'iptal']);
// The template's quick reply label (normalised). Some clients deliver the label without our OPT_OUT payload.
const OPT_OUT_BUTTON_TEXT = 'bir daha gönderme';
const CONFIRMATION_TEXT = 'Artık sepet hatırlatması almayacaksınız.';

// Lowercase (Turkish), fold dotless i, and drop leading/trailing punctuation, digits, whitespace and emoji.
function normalizeText(text: string): string {
  return text
    .toLocaleLowerCase('tr-TR')
    .replace(/ı/g, 'i')
    .replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '')
    .replace(/\s+/g, ' ');
}

export function isOptOutMessage(ev: { text: string | null; buttonPayload: string | null; buttonText?: string | null }): {
  optOut: boolean;
  source: 'BUTTON' | 'TEXT' | null;
} {
  if (ev.buttonPayload === OPT_OUT_PAYLOAD) return { optOut: true, source: 'BUTTON' };
  if (ev.buttonText && normalizeText(ev.buttonText) === OPT_OUT_BUTTON_TEXT) return { optOut: true, source: 'BUTTON' };
  if (ev.text !== null && STOP_WORDS.has(normalizeText(ev.text))) {
    return { optOut: true, source: 'TEXT' };
  }
  return { optOut: false, source: null };
}

async function customerIdsForPhone(merchantId: string, phone: string): Promise<string[]> {
  const carts = await prisma.recoveryCart.findMany({
    where: { merchantId, phone, customerId: { not: null } },
    select: { customerId: true },
  });
  return [...new Set(carts.map((c) => c.customerId as string))];
}

/** Sets every customer to not-subscribed in ikas; true only if all updates succeeded (and there was at least one). */
async function syncToIkas(gw: IkasGateway, customerIds: string[]): Promise<boolean> {
  if (customerIds.length === 0) return false;
  let allOk = true;
  for (const id of customerIds) {
    try {
      await gw.setSmsUnsubscribed(id);
    } catch (error) {
      allOk = false;
      console.error('[opt-out] ikas consent update failed:', error instanceof Error ? error.message : 'unknown error');
    }
  }
  return allOk;
}

export async function applyOptOut(args: {
  merchantId: string;
  phone: string;
  source: 'BUTTON' | 'TEXT';
  gw: IkasGateway | null;
  meta: MetaClient | null;
}): Promise<void> {
  const { merchantId, source, gw, meta } = args;
  const phone = normalizePhone(args.phone);
  if (!phone) {
    console.warn('[opt-out] ignored opt-out from a non-messageable number');
    return;
  }

  const customerIds = await customerIdsForPhone(merchantId, phone);
  const key = { merchantId_phone: { merchantId, phone } };
  // Atomic "first opt-out" decision: only one concurrent delivery can insert the row.
  const created = await prisma.optOut.createMany({
    data: [{ merchantId, phone, source, customerId: customerIds[0] ?? null }],
    skipDuplicates: true,
  });
  const isNew = created.count === 1;
  if (!isNew && customerIds[0]) {
    // A repeat opt-out may involve new customers: re-sync them all and only mark synced once every update succeeds.
    await prisma.optOut.update({ where: key, data: { customerId: customerIds[0], syncedToIkas: false } });
  }

  // SENDING messages are guarded by the sender, which re-reads OptOut right before sending.
  await prisma.$transaction([
    prisma.scheduledMessage.updateMany({
      where: { merchantId, status: 'PENDING', recoveryCart: { phone } },
      data: { status: 'CANCELLED' },
    }),
    prisma.recoveryCart.updateMany({
      where: { merchantId, phone, status: 'TRACKING' },
      data: { status: 'SKIPPED', skipReason: 'OPTED_OUT' },
    }),
  ]);

  if (gw && (await syncToIkas(gw, customerIds))) {
    await prisma.optOut.update({ where: key, data: { syncedToIkas: true } });
  }

  // Confirm only the first time, so Meta redeliveries and repeated stop words do not re-message the customer.
  if (meta && isNew) {
    try {
      await meta.sendText({ to: phone.replace('+', ''), body: CONFIRMATION_TEXT });
    } catch (error) {
      console.error(
        `[opt-out] confirmation not sent to ${maskPhone(phone)}:`,
        error instanceof Error ? error.message : 'unknown error',
      );
    }
  }
}

/** Retries the ikas consent update for opt-outs that could not be synced. Returns how many were synced now. */
export async function retryUnsyncedOptOuts(merchantId: string, gw: IkasGateway): Promise<number> {
  const pending = await prisma.optOut.findMany({ where: { merchantId, syncedToIkas: false } });
  let synced = 0;
  for (const optOut of pending) {
    const ids = new Set(await customerIdsForPhone(merchantId, optOut.phone));
    if (optOut.customerId) ids.add(optOut.customerId);
    if (await syncToIkas(gw, [...ids])) {
      await prisma.optOut.update({ where: { id: optOut.id }, data: { syncedToIkas: true } });
      synced++;
    }
  }
  return synced;
}

export async function applyStatusUpdate(
  merchantId: string,
  ev: { messageId: string; status: 'sent' | 'delivered' | 'read' | 'failed'; errorTitle: string | null },
): Promise<void> {
  // Guarded by the current status so updates only move forward (SENT < DELIVERED < READ) and never race backwards.
  const where = { merchantId, metaMessageId: ev.messageId };
  switch (ev.status) {
    case 'sent':
      await prisma.scheduledMessage.updateMany({ where: { ...where, status: 'SENDING' }, data: { status: 'SENT' } });
      break;
    case 'delivered':
      await prisma.scheduledMessage.updateMany({
        where: { ...where, status: { in: ['SENDING', 'SENT'] } },
        data: { status: 'DELIVERED' },
      });
      break;
    case 'read':
      await prisma.scheduledMessage.updateMany({
        where: { ...where, status: { in: ['SENDING', 'SENT', 'DELIVERED'] } },
        data: { status: 'READ' },
      });
      break;
    case 'failed':
      await prisma.scheduledMessage.updateMany({
        where: { ...where, status: { in: ['SENDING', 'SENT'] } },
        data: { status: 'FAILED', error: ev.errorTitle?.slice(0, 500) ?? 'Meta delivery failed' },
      });
      break;
  }
}
