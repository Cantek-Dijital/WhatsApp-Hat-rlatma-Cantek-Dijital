import crypto from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getConnectionView, getMetaClientForMerchant, saveConnection } from '@/server/whatsapp/connection';
import { resetDb } from '../../../../../../test/reset-db';
import { GET, POST } from './route';

const setSmsUnsubscribed = vi.fn(async () => undefined);
vi.mock('@/server/ikas/gateway', () => ({
  createIkasGateway: vi.fn(async () => ({ setSmsUnsubscribed })),
}));

vi.mock('@/server/whatsapp/connection', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/server/whatsapp/connection')>();
  return { ...actual, getMetaClientForMerchant: vi.fn(actual.getMetaClientForMerchant) };
});

const APP_SECRET = 'app-secret-value-xyz';
let key = '';
let verifyToken = '';

const ctx = (connectionKey: string) => ({ params: Promise.resolve({ connectionKey }) });
const url = (qs: string) => `http://localhost/api/webhooks/whatsapp/x?${qs}`;
const sign = (body: string, secret = APP_SECRET) =>
  `sha256=${crypto.createHmac('sha256', secret).update(body, 'utf8').digest('hex')}`;
const post = (body: string, signature: string | null) =>
  new NextRequest('http://localhost/api/webhooks/whatsapp/x', {
    method: 'POST',
    body,
    headers: signature ? { 'x-hub-signature-256': signature } : {},
  });

const payload = (value: unknown) => JSON.stringify({ entry: [{ changes: [{ value }] }] });

beforeEach(async () => {
  await resetDb();
  setSmsUnsubscribed.mockClear();
  await prisma.merchant.create({ data: { id: 'm1', authorizedAppId: 'a1', storeName: 's' } });
  await saveConnection('m1', { phoneNumberId: 'PN1', wabaId: 'W1', accessToken: 'tok-1234', appSecret: APP_SECRET });
  const row = await prisma.whatsAppConnection.findUniqueOrThrow({ where: { merchantId: 'm1' } });
  key = row.connectionKey;
  verifyToken = row.verifyToken;
});

describe('GET /api/webhooks/whatsapp/[connectionKey]', () => {
  it('rejects a wrong verify token with 403', async () => {
    const res = await GET(new NextRequest(url('hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=abc')), ctx(key));
    expect(res.status).toBe(403);
    expect((await getConnectionView('m1')).webhookVerified).toBe(false);
  });

  it('echoes the challenge and records webhookVerifiedAt for the right token', async () => {
    const res = await GET(
      new NextRequest(url(`hub.mode=subscribe&hub.verify_token=${verifyToken}&hub.challenge=abc123`)),
      ctx(key),
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('abc123');
    expect((await getConnectionView('m1')).webhookVerified).toBe(true);
  });

  it('returns 404 for an unknown connection key', async () => {
    const res = await GET(new NextRequest(url(`hub.mode=subscribe&hub.verify_token=${verifyToken}&hub.challenge=a`)), ctx('nope'));
    expect(res.status).toBe(404);
  });
});

describe('POST /api/webhooks/whatsapp/[connectionKey]', () => {
  it('returns 404 for an unknown connection key', async () => {
    const body = payload({});
    expect((await POST(post(body, sign(body)), ctx('nope'))).status).toBe(404);
  });

  it('rejects invalid or missing signatures with 401', async () => {
    const body = payload({});
    expect((await POST(post(body, sign(body, 'other-secret')), ctx(key))).status).toBe(401);
    expect((await POST(post(body, null), ctx(key))).status).toBe(401);
  });

  it('records signedWebhookAt only for a correctly signed request', async () => {
    const body = payload({ statuses: [{ id: 'wamid.unknown', status: 'delivered' }] });
    await POST(post(body, sign(body, 'other-secret')), ctx(key));
    expect((await getConnectionView('m1')).webhookSigned).toBe(false);
    expect((await POST(post(body, sign(body)), ctx(key))).status).toBe(200);
    expect((await getConnectionView('m1')).webhookSigned).toBe(true);
  });

  it('rejects with 401 when the connection has no app secret', async () => {
    await prisma.whatsAppConnection.update({ where: { merchantId: 'm1' }, data: { appSecretEnc: null } });
    const body = payload({});
    expect((await POST(post(body, sign(body, '')), ctx(key))).status).toBe(401);
  });

  it('applies an opt-out button reply and a delivery status from a signed request', async () => {
    const cart = await prisma.recoveryCart.create({
      data: {
        merchantId: 'm1', cartId: 'k1', phone: '+905321234567', customerId: 'c1', totalPrice: 10,
        currencyCode: 'TRY', lastActivityDate: new Date(), status: 'TRACKING',
      },
    });
    await prisma.scheduledMessage.create({
      data: { recoveryCartId: cart.id, merchantId: 'm1', stepIndex: 0, sendAt: new Date(), status: 'SENT', metaMessageId: 'wamid.1' },
    });
    await prisma.scheduledMessage.create({
      data: { recoveryCartId: cart.id, merchantId: 'm1', stepIndex: 1, sendAt: new Date(), status: 'PENDING' },
    });
    const body = payload({
      messages: [{ from: '905321234567', type: 'button', button: { payload: 'OPT_OUT', text: 'Bir daha gönderme' } }],
      statuses: [{ id: 'wamid.1', status: 'delivered' }],
    });

    const res = await POST(post(body, sign(body)), ctx(key));

    expect(res.status).toBe(200);
    expect(await prisma.optOut.count({ where: { merchantId: 'm1', phone: '+905321234567', syncedToIkas: true } })).toBe(1);
    expect(setSmsUnsubscribed).toHaveBeenCalledWith('c1');
    const msgs = await prisma.scheduledMessage.findMany({ orderBy: { stepIndex: 'asc' } });
    expect(msgs.map((m) => m.status)).toEqual(['DELIVERED', 'CANCELLED']);
    expect((await prisma.recoveryCart.findUniqueOrThrow({ where: { id: cart.id } })).skipReason).toBe('OPTED_OUT');
  });

  it('treats a "Bir daha gönderme" button reply without the OPT_OUT payload as an opt-out', async () => {
    const body = payload({ messages: [{ from: '905321234567', type: 'button', button: { text: 'Bir daha gönderme' } }] });
    expect((await POST(post(body, sign(body)), ctx(key))).status).toBe(200);
    expect(await prisma.optOut.count({ where: { merchantId: 'm1', phone: '+905321234567', source: 'BUTTON' } })).toBe(1);
  });

  it('ignores unrelated customer messages', async () => {
    const body = payload({ messages: [{ from: '905321234567', type: 'text', text: { body: 'durum nedir' } }] });
    expect((await POST(post(body, sign(body)), ctx(key))).status).toBe(200);
    expect(await prisma.optOut.count()).toBe(0);
  });

  it('still records the opt-out when the meta client lookup throws', async () => {
    vi.mocked(getMetaClientForMerchant).mockRejectedValueOnce(new Error('db down'));
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const body = payload({ messages: [{ from: '905321234567', type: 'text', text: { body: 'IPTAL' } }] });
    expect((await POST(post(body, sign(body)), ctx(key))).status).toBe(200);
    spy.mockRestore();
    expect(await prisma.optOut.count({ where: { merchantId: 'm1', phone: '+905321234567' } })).toBe(1);
  });

  it('returns 200 for a malformed but correctly signed payload', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const body = JSON.stringify({ entry: [{ changes: [{ value: { messages: 'x', statuses: 5 } }] }, null] });
    expect((await POST(post(body, sign(body)), ctx(key))).status).toBe(200);
    spy.mockRestore();
  });
});
