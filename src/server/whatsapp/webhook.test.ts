import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseMetaWebhook, verifyMetaSignature } from './webhook';

const SECRET = 'app-secret';
const body = '{"a":1}';
const sig = 'sha256=' + createHmac('sha256', SECRET).update(body).digest('hex');

describe('verifyMetaSignature', () => {
  it('accepts a correct signature', () => {
    expect(verifyMetaSignature(body, sig, SECRET)).toBe(true);
  });
  it('rejects wrong, missing or malformed headers', () => {
    expect(verifyMetaSignature(body, sig.replace(/.$/, '0'), SECRET)).toBe(false);
    expect(verifyMetaSignature(body, null, SECRET)).toBe(false);
    expect(verifyMetaSignature(body, 'sha256=zz', SECRET)).toBe(false);
    expect(verifyMetaSignature(body, sig, 'other')).toBe(false);
    expect(verifyMetaSignature(body + ' ', sig, SECRET)).toBe(false);
    expect(verifyMetaSignature(body, 'sha256=' + createHmac('sha256', '').update(body).digest('hex'), '')).toBe(false);
  });
});

function wrap(value: unknown) {
  return { object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value }] }] };
}

describe('parseMetaWebhook', () => {
  it('parses button, interactive and text messages', () => {
    const events = parseMetaWebhook(
      wrap({
        messages: [
          { from: '905321234567', type: 'button', button: { payload: 'OPT_OUT', text: 'Bir daha gönderme' } },
          { from: '905321234568', type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'OPT_OUT', title: 'Bir daha gönderme' } } },
          { from: '905321234569', type: 'text', text: { body: 'Dur' } },
          { from: '905321234570', type: 'button', button: { text: 'Bir daha gönderme' } },
        ],
      }),
    );
    expect(events).toEqual([
      { kind: 'message', from: '905321234567', text: null, buttonPayload: 'OPT_OUT', buttonText: 'Bir daha gönderme' },
      { kind: 'message', from: '905321234568', text: null, buttonPayload: 'OPT_OUT', buttonText: 'Bir daha gönderme' },
      { kind: 'message', from: '905321234569', text: 'Dur', buttonPayload: null, buttonText: null },
      { kind: 'message', from: '905321234570', text: null, buttonPayload: null, buttonText: 'Bir daha gönderme' },
    ]);
  });

  it('parses statuses', () => {
    const events = parseMetaWebhook(
      wrap({
        statuses: [
          { id: 'wamid.1', status: 'delivered' },
          { id: 'wamid.2', status: 'failed', errors: [{ code: 131026, title: 'Message undeliverable' }] },
          { id: 'wamid.3', status: 'deleted' },
          { id: 'wamid.4', status: 'sent' },
          { id: 'wamid.5', status: 'read' },
          { id: 'wamid.6', status: 'failed', errors: [] },
        ],
      }),
    );
    expect(events).toEqual([
      { kind: 'status', messageId: 'wamid.1', status: 'delivered', errorTitle: null },
      { kind: 'status', messageId: 'wamid.2', status: 'failed', errorTitle: 'Message undeliverable' },
      { kind: 'status', messageId: 'wamid.4', status: 'sent', errorTitle: null },
      { kind: 'status', messageId: 'wamid.5', status: 'read', errorTitle: null },
      { kind: 'status', messageId: 'wamid.6', status: 'failed', errorTitle: null },
    ]);
  });

  it('returns [] for unexpected shapes without throwing', () => {
    for (const b of [null, undefined, 'x', 5, {}, { entry: 'x' }, { entry: [null, { changes: 3 }] }, wrap(null), wrap({ messages: 'x' })]) {
      expect(parseMetaWebhook(b)).toEqual([]);
    }
  });
});
