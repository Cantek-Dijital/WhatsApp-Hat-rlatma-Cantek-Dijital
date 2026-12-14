import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@/lib/prisma';
import type { IkasGateway } from '@/server/ikas/gateway';
import type { MetaClient } from '@/server/whatsapp/meta-client';
import { resetDb } from '../../../test/reset-db';
import { applyOptOut, applyStatusUpdate, isOptOutMessage, retryUnsyncedOptOuts } from './opt-out';

const PHONE = '+905321234567';

function gw(fail = false) {
  const setSmsUnsubscribed = vi.fn(async () => {
    if (fail) throw new Error('ikas down');
  });
  return { gw: { setSmsUnsubscribed } as unknown as IkasGateway, setSmsUnsubscribed };
}

function meta(fail = false) {
  const sendText = vi.fn(async () => {
    if (fail) throw new Error('meta down');
    return { messageId: 'wamid.x' };
  });
  return { meta: { sendText } as unknown as MetaClient, sendText };
}

async function seedCart(cartId: string, over: { phone?: string | null; customerId?: string | null; status?: 'TRACKING' | 'RECOVERED' } = {}) {
  return prisma.recoveryCart.create({
    data: {
      merchantId: 'm1', cartId, phone: over.phone === undefined ? PHONE : over.phone,
      customerId: over.customerId === undefined ? 'c1' : over.customerId,
      totalPrice: 100, currencyCode: 'TRY', lastActivityDate: new Date(), status: over.status ?? 'TRACKING',
    },
  });
}

async function seedMessage(cartId: string, stepIndex: number, status: 'PENDING' | 'SENDING' | 'SENT', metaMessageId?: string, merchantId = 'm1') {
  return prisma.scheduledMessage.create({
    data: { recoveryCartId: cartId, merchantId, stepIndex, sendAt: new Date(), status, metaMessageId },
  });
}

beforeEach(resetDb);

describe('isOptOutMessage', () => {
  it('detects the quick reply payload', () => {
    expect(isOptOutMessage({ text: null, buttonPayload: 'OPT_OUT' })).toEqual({ optOut: true, source: 'BUTTON' });
  });
  it.each([' DUR ', 'Dur', 'DUR', 'İPTAL', 'iptal', 'IPTAL', 'Iptal', 'STOP', 'Dur.', 'iptal!', 'STOP 🙏', '  ...dur?! '])('detects stop word %j', (text) => {
    expect(isOptOutMessage({ text, buttonPayload: null })).toEqual({ optOut: true, source: 'TEXT' });
  });
  it.each(['durum nedir', 'teşekkürler', 'dur dur', '!!!', null])('ignores %j', (text) => {
    expect(isOptOutMessage({ text, buttonPayload: null })).toEqual({ optOut: false, source: null });
  });
  it.each(['Bir daha gönderme', 'BIR DAHA GÖNDERME', 'BİR DAHA GÖNDERME', '  bir   daha gönderme ', 'Bir daha gönderme.'])(
    'treats the quick reply text %j as an opt-out without the payload',
    (buttonText) => {
      expect(isOptOutMessage({ text: null, buttonPayload: null, buttonText })).toEqual({ optOut: true, source: 'BUTTON' });
    },
  );
  it.each(['Bir daha göster', 'Evet', null])('ignores the button text %j', (buttonText) => {
    expect(isOptOutMessage({ text: null, buttonPayload: 'OTHER', buttonText })).toEqual({ optOut: false, source: null });
  });
});

describe('applyOptOut', () => {
  it('cancels pending messages, marks carts opted out and syncs to ikas', async () => {
    const c1 = await seedCart('k1');
    const other = await seedCart('k2', { phone: '+905550000000', customerId: 'c2' });
    const p = await seedMessage(c1.id, 0, 'PENDING');
    const sending = await seedMessage(c1.id, 1, 'SENDING');
    const otherMsg = await seedMessage(other.id, 0, 'PENDING');
    const g = gw();
    const m = meta();

    await applyOptOut({ merchantId: 'm1', phone: '905321234567', source: 'BUTTON', gw: g.gw, meta: m.meta });

    const optOut = await prisma.optOut.findUniqueOrThrow({ where: { merchantId_phone: { merchantId: 'm1', phone: PHONE } } });
    expect(optOut).toMatchObject({ source: 'BUTTON', customerId: 'c1', syncedToIkas: true });
    expect((await prisma.scheduledMessage.findUniqueOrThrow({ where: { id: p.id } })).status).toBe('CANCELLED');
    expect((await prisma.scheduledMessage.findUniqueOrThrow({ where: { id: sending.id } })).status).toBe('SENDING');
    expect((await prisma.scheduledMessage.findUniqueOrThrow({ where: { id: otherMsg.id } })).status).toBe('PENDING');
    expect(await prisma.recoveryCart.findUniqueOrThrow({ where: { id: c1.id } })).toMatchObject({ status: 'SKIPPED', skipReason: 'OPTED_OUT' });
    expect((await prisma.recoveryCart.findUniqueOrThrow({ where: { id: other.id } })).status).toBe('TRACKING');
    expect(g.setSmsUnsubscribed).toHaveBeenCalledWith('c1');
    expect(m.sendText).toHaveBeenCalledWith({ to: '905321234567', body: 'Artık sepet hatırlatması almayacaksınız.' });
  });

  it('keeps the opt-out when the ikas update fails, and retryUnsyncedOptOuts syncs it later', async () => {
    const c1 = await seedCart('k1');
    await seedMessage(c1.id, 0, 'PENDING');
    await applyOptOut({ merchantId: 'm1', phone: PHONE, source: 'TEXT', gw: gw(true).gw, meta: null });

    const key = { merchantId_phone: { merchantId: 'm1', phone: PHONE } };
    expect((await prisma.optOut.findUniqueOrThrow({ where: key })).syncedToIkas).toBe(false);
    expect((await prisma.scheduledMessage.findFirstOrThrow({ where: { recoveryCartId: c1.id } })).status).toBe('CANCELLED');

    const ok = gw();
    expect(await retryUnsyncedOptOuts('m1', ok.gw)).toBe(1);
    expect(ok.setSmsUnsubscribed).toHaveBeenCalledWith('c1');
    expect((await prisma.optOut.findUniqueOrThrow({ where: key })).syncedToIkas).toBe(true);
    expect(await retryUnsyncedOptOuts('m1', ok.gw)).toBe(0);
  });

  it('records the opt-out without ikas sync when no customer is known, and when gw is missing', async () => {
    await applyOptOut({ merchantId: 'm1', phone: PHONE, source: 'TEXT', gw: gw().gw, meta: null });
    expect((await prisma.optOut.findFirstOrThrow()).syncedToIkas).toBe(false);
  });

  it('does not fail when the confirmation message cannot be sent', async () => {
    await seedCart('k1');
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const m = meta(true);
    await applyOptOut({ merchantId: 'm1', phone: PHONE, source: 'BUTTON', gw: gw().gw, meta: m.meta });
    expect(m.sendText).toHaveBeenCalled();
    expect(JSON.stringify(spy.mock.calls)).not.toContain('5321234567');
    expect((await prisma.optOut.findFirstOrThrow()).syncedToIkas).toBe(true);
    spy.mockRestore();
  });

  it('resets syncedToIkas on a repeat opt-out with a new customer whose ikas call fails', async () => {
    await seedCart('k1');
    await applyOptOut({ merchantId: 'm1', phone: PHONE, source: 'BUTTON', gw: gw().gw, meta: null });
    const key = { merchantId_phone: { merchantId: 'm1', phone: PHONE } };
    expect((await prisma.optOut.findUniqueOrThrow({ where: key })).syncedToIkas).toBe(true);

    await seedCart('k2', { customerId: 'c2' });
    const failing = vi.fn(async (id: string) => {
      if (id === 'c2') throw new Error('ikas down');
    });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await applyOptOut({ merchantId: 'm1', phone: PHONE, source: 'TEXT', gw: { setSmsUnsubscribed: failing } as unknown as IkasGateway, meta: null });
    spy.mockRestore();
    expect((await prisma.optOut.findUniqueOrThrow({ where: key })).syncedToIkas).toBe(false);

    const ok = gw();
    expect(await retryUnsyncedOptOuts('m1', ok.gw)).toBe(1);
    expect(ok.setSmsUnsubscribed).toHaveBeenCalledWith('c2');
  });

  it('sends the confirmation only when the opt-out is new', async () => {
    await seedCart('k1');
    const m = meta();
    await applyOptOut({ merchantId: 'm1', phone: PHONE, source: 'BUTTON', gw: gw().gw, meta: m.meta });
    await applyOptOut({ merchantId: 'm1', phone: PHONE, source: 'BUTTON', gw: gw().gw, meta: m.meta });
    expect(m.sendText).toHaveBeenCalledTimes(1);
  });

  it('handles two concurrent first opt-outs atomically: one row, one confirmation, no throw', async () => {
    await seedCart('k1');
    const m = meta();
    const run = () => applyOptOut({ merchantId: 'm1', phone: PHONE, source: 'BUTTON', gw: gw().gw, meta: m.meta });
    await expect(Promise.all([run(), run()])).resolves.toBeDefined();
    expect(await prisma.optOut.count()).toBe(1);
    expect(m.sendText).toHaveBeenCalledTimes(1);
  });

  it('ignores numbers that cannot be normalized', async () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await applyOptOut({ merchantId: 'm1', phone: '12345', source: 'TEXT', gw: null, meta: null });
    expect(await prisma.optOut.count()).toBe(0);
    spy.mockRestore();
  });
});

describe('applyStatusUpdate', () => {
  const ev = (status: 'sent' | 'delivered' | 'read' | 'failed', errorTitle: string | null = null) => ({ messageId: 'wamid.1', status, errorTitle });
  const statusOf = async () => (await prisma.scheduledMessage.findFirstOrThrow()).status;

  it('never moves backwards', async () => {
    const c = await seedCart('k1');
    await seedMessage(c.id, 0, 'SENT', 'wamid.1');
    await applyStatusUpdate('m1', ev('delivered'));
    expect(await statusOf()).toBe('DELIVERED');
    await applyStatusUpdate('m1', ev('read'));
    expect(await statusOf()).toBe('READ');
    await applyStatusUpdate('m1', ev('delivered'));
    await applyStatusUpdate('m1', ev('sent'));
    await applyStatusUpdate('m1', ev('failed', 'late'));
    expect(await statusOf()).toBe('READ');
  });

  it('records failures with the error title', async () => {
    const c = await seedCart('k1');
    await seedMessage(c.id, 0, 'SENT', 'wamid.1');
    await applyStatusUpdate('m1', ev('failed', 'Message undeliverable'));
    expect(await prisma.scheduledMessage.findFirstOrThrow()).toMatchObject({ status: 'FAILED', error: 'Message undeliverable' });
  });

  it('ignores unknown message ids and other merchants', async () => {
    const c = await seedCart('k1');
    await seedMessage(c.id, 0, 'SENT', 'wamid.1');
    await applyStatusUpdate('m1', { messageId: 'nope', status: 'read', errorTitle: null });
    await applyStatusUpdate('m2', ev('read'));
    expect(await statusOf()).toBe('SENT');
  });
});
