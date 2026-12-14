import { createHmac, timingSafeEqual } from 'node:crypto';

export function verifyMetaSignature(rawBody: string, signatureHeader: string | null, appSecret: string): boolean {
  if (!appSecret || !signatureHeader || !signatureHeader.startsWith('sha256=')) return false;
  const provided = signatureHeader.slice('sha256='.length);
  if (!/^[0-9a-f]{64}$/i.test(provided)) return false;
  const expected = createHmac('sha256', appSecret).update(rawBody, 'utf8').digest();
  return timingSafeEqual(expected, Buffer.from(provided, 'hex'));
}

export type MetaInboundEvent =
  | { kind: 'message'; from: string; text: string | null; buttonPayload: string | null; buttonText: string | null }
  | { kind: 'status'; messageId: string; status: 'sent' | 'delivered' | 'read' | 'failed'; errorTitle: string | null };

type Json = Record<string, unknown>;

function rec(v: unknown): Json | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : null;
}

function str(v: unknown): string | null {
  return typeof v === 'string' ? v : null;
}

const STATUSES = new Set(['sent', 'delivered', 'read', 'failed']);

export function parseMetaWebhook(body: unknown): MetaInboundEvent[] {
  const events: MetaInboundEvent[] = [];
  const entries = rec(body)?.entry;
  if (!Array.isArray(entries)) return events;

  for (const entry of entries) {
    const changes = rec(entry)?.changes;
    if (!Array.isArray(changes)) continue;
    for (const change of changes) {
      const value = rec(rec(change)?.value);
      if (!value) continue;

      if (Array.isArray(value.messages)) {
        for (const m of value.messages) {
          const msg = rec(m);
          const from = str(msg?.from);
          if (!msg || !from) continue;
          const text = str(rec(msg.text)?.body);
          const buttonReply = rec(rec(msg.interactive)?.button_reply);
          const buttonPayload = str(rec(msg.button)?.payload) ?? str(buttonReply?.id);
          const buttonText = str(rec(msg.button)?.text) ?? str(buttonReply?.title);
          events.push({ kind: 'message', from, text, buttonPayload, buttonText });
        }
      }

      if (Array.isArray(value.statuses)) {
        for (const s of value.statuses) {
          const st = rec(s);
          const id = str(st?.id);
          const status = str(st?.status);
          if (!st || !id || !status || !STATUSES.has(status)) continue;
          const errors = Array.isArray(st.errors) ? st.errors : [];
          events.push({
            kind: 'status',
            messageId: id,
            status: status as 'sent' | 'delivered' | 'read' | 'failed',
            errorTitle: str(rec(errors[0])?.title),
          });
        }
      }
    }
  }
  return events;
}
