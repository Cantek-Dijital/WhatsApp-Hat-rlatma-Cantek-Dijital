import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@/lib/prisma';
import { serverConfig } from '@/server/config';
import { DEFAULT_FLOW_SETTINGS, loadFlowSettings, saveFlowSettings } from '@/server/recovery/settings';
import { resetDb } from '../../../test/reset-db';
import {
  canEnableFlow,
  getAppSecretForConnectionKey,
  getConnectionView,
  getMetaClientForMerchant,
  markConnectionError,
  saveConnection,
  syncTemplates,
  verifyConnection,
  type ConnectionView,
  type TemplateView,
} from './connection';
import { MetaApiError, type MetaClient } from './meta-client';
import { APP_TEMPLATES } from './templates';

const TOKEN = 'EAAG-super-secret-token-1234';
const SECRET = 'app-secret-value-xyz';

function fakeMeta(overrides: Partial<MetaClient> = {}): MetaClient {
  return {
    getPhoneNumber: vi.fn(async () => ({ displayPhoneNumber: '+90 532 000 00 00', verifiedName: 'Mağaza', qualityRating: 'GREEN' })),
    subscribeApp: vi.fn(async () => undefined),
    sendTemplate: vi.fn(),
    sendText: vi.fn(),
    createTemplate: vi.fn(async () => ({ id: 'T1', status: 'PENDING' })),
    updateTemplate: vi.fn(async () => undefined),
    listTemplates: vi.fn(async () => []),
    ...overrides,
  } as MetaClient;
}

const input = { phoneNumberId: 'PN1', wabaId: 'W1', accessToken: TOKEN, appSecret: SECRET };

beforeEach(async () => {
  await resetDb();
  await prisma.merchant.create({ data: { id: 'm1', authorizedAppId: 'a1', storeName: 's' } });
});

describe('getConnectionView / saveConnection', () => {
  it('creates a connection key and verify token on first read', async () => {
    const v = await getConnectionView('m1');
    expect(v.status).toBe('NOT_CONNECTED');
    expect(v.verifyToken.length).toBeGreaterThan(10);
    const row = await prisma.whatsAppConnection.findUniqueOrThrow({ where: { merchantId: 'm1' } });
    expect(row.connectionKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(v.webhookUrl).toBe(`${serverConfig.deployUrl}/api/webhooks/whatsapp/${row.connectionKey}`);
    expect((await getConnectionView('m1')).verifyToken).toBe(v.verifyToken);
  });

  it('stores secrets encrypted and never exposes them in the view', async () => {
    const v = await saveConnection('m1', input);
    const row = await prisma.whatsAppConnection.findUniqueOrThrow({ where: { merchantId: 'm1' } });
    expect(row.accessTokenEnc).not.toBeNull();
    expect(JSON.stringify(row)).not.toContain(TOKEN);
    expect(JSON.stringify(row)).not.toContain(SECRET);
    const json = JSON.stringify(v);
    expect(json).not.toContain(TOKEN);
    expect(json).not.toContain(SECRET);
    expect(v.accessTokenLast4).toBe('1234');
    expect(v.hasAppSecret).toBe(true);
  });

  it('keeps the old secrets when they are omitted or blank', async () => {
    await saveConnection('m1', input);
    const before = await prisma.whatsAppConnection.findUniqueOrThrow({ where: { merchantId: 'm1' } });
    const v = await saveConnection('m1', { phoneNumberId: 'PN1', wabaId: 'W1', accessToken: '', appSecret: '' });
    const after = await prisma.whatsAppConnection.findUniqueOrThrow({ where: { merchantId: 'm1' } });
    expect(after.accessTokenEnc).toBe(before.accessTokenEnc);
    expect(after.appSecretEnc).toBe(before.appSecretEnc);
    expect(v.accessTokenLast4).toBe('1234');
  });

  it('resets to NOT_CONNECTED only when credentials change', async () => {
    await saveConnection('m1', input);
    await verifyConnection('m1', fakeMeta());
    expect((await saveConnection('m1', { phoneNumberId: 'PN1', wabaId: 'W1' })).status).toBe('VERIFIED');
    expect((await saveConnection('m1', { phoneNumberId: 'PN2', wabaId: 'W1' })).status).toBe('NOT_CONNECTED');
    await verifyConnection('m1', fakeMeta());
    expect((await saveConnection('m1', { phoneNumberId: 'PN2', wabaId: 'W1', accessToken: 'new-token-9999' })).status).toBe('NOT_CONNECTED');
  });
});

describe('signed webhook state', () => {
  const markSigned = () => prisma.whatsAppConnection.update({ where: { merchantId: 'm1' }, data: { signedWebhookAt: new Date() } });

  it('reports webhookSigned from signedWebhookAt', async () => {
    await saveConnection('m1', input);
    expect((await getConnectionView('m1')).webhookSigned).toBe(false);
    await markSigned();
    expect((await getConnectionView('m1')).webhookSigned).toBe(true);
  });

  it('keeps the signed state when nothing changes', async () => {
    await saveConnection('m1', input);
    await markSigned();
    expect((await saveConnection('m1', { phoneNumberId: 'PN1', wabaId: 'W1', accessToken: TOKEN, appSecret: SECRET })).webhookSigned).toBe(true);
    expect((await saveConnection('m1', { phoneNumberId: 'PN1', wabaId: 'W1' })).webhookSigned).toBe(true);
  });

  it('clears the signed state and disables the flow when the App Secret changes', async () => {
    await saveConnection('m1', input);
    await verifyConnection('m1', fakeMeta());
    await markSigned();
    await saveFlowSettings('m1', { enabled: true, data: DEFAULT_FLOW_SETTINGS });
    const v = await saveConnection('m1', { phoneNumberId: 'PN1', wabaId: 'W1', appSecret: 'another-secret' });
    expect(v.webhookSigned).toBe(false);
    expect(v.status).toBe('VERIFIED');
    expect((await loadFlowSettings('m1')).enabled).toBe(false);
  });

  it('clears the signed state when credentials change', async () => {
    await saveConnection('m1', input);
    await markSigned();
    expect((await saveConnection('m1', { phoneNumberId: 'PN2', wabaId: 'W1' })).webhookSigned).toBe(false);
  });
});

describe('verifyConnection', () => {
  it('marks ERROR with lastError when Meta fails', async () => {
    await saveConnection('m1', input);
    const meta = fakeMeta({ getPhoneNumber: vi.fn(async () => { throw new MetaApiError('Meta API error: bad token', { code: 190, httpStatus: 401 }); }) });
    const v = await verifyConnection('m1', meta);
    expect(v.status).toBe('ERROR');
    expect(v.lastError).toContain('bad token');
  });

  it('marks VERIFIED and stores display name and quality', async () => {
    await saveConnection('m1', input);
    const v = await verifyConnection('m1', fakeMeta());
    expect(v).toMatchObject({ status: 'VERIFIED', displayName: 'Mağaza', qualityRating: 'GREEN', lastError: null });
  });

  it('subscribes the app to the WABA webhooks on verification', async () => {
    await saveConnection('m1', input);
    const meta = fakeMeta();
    await verifyConnection('m1', meta);
    expect(meta.subscribeApp).toHaveBeenCalledTimes(1);
  });

  it('marks ERROR when the webhook subscription is refused', async () => {
    await saveConnection('m1', input);
    const meta = fakeMeta({
      subscribeApp: vi.fn(async () => {
        throw new MetaApiError('Meta API error: missing permission', { code: 200, httpStatus: 403 });
      }),
    });
    const v = await verifyConnection('m1', meta);
    expect(v.status).toBe('ERROR');
    expect(v.lastError).toContain('missing permission');
  });
});

describe('getMetaClientForMerchant / getAppSecretForConnectionKey', () => {
  it('returns null unless VERIFIED', async () => {
    await saveConnection('m1', input);
    expect(await getMetaClientForMerchant('m1')).toBeNull();
    await verifyConnection('m1', fakeMeta());
    expect(await getMetaClientForMerchant('m1')).not.toBeNull();
  });

  it('resolves the decrypted app secret by connection key', async () => {
    await saveConnection('m1', input);
    const row = await prisma.whatsAppConnection.findUniqueOrThrow({ where: { merchantId: 'm1' } });
    expect(await getAppSecretForConnectionKey(row.connectionKey)).toEqual({ merchantId: 'm1', appSecret: SECRET, verifyToken: row.verifyToken });
    expect(await getAppSecretForConnectionKey('unknown')).toBeNull();
  });
});

describe('credential failures disable the flow', () => {
  async function enabledFlowWithPending() {
    await saveFlowSettings('m1', { enabled: true, data: DEFAULT_FLOW_SETTINGS });
    const cart = await prisma.recoveryCart.create({
      data: { merchantId: 'm1', cartId: 'c1', totalPrice: 100, currencyCode: 'TRY', lastActivityDate: new Date(), status: 'TRACKING' },
    });
    await prisma.scheduledMessage.create({ data: { recoveryCartId: cart.id, merchantId: 'm1', stepIndex: 0, sendAt: new Date() } });
  }
  const expectDisabled = async () => {
    expect((await loadFlowSettings('m1')).enabled).toBe(false);
    expect((await prisma.scheduledMessage.findFirstOrThrow()).status).toBe('CANCELLED');
  };

  it('credential change on an enabled flow disables it and cancels pending messages', async () => {
    await saveConnection('m1', input);
    await verifyConnection('m1', fakeMeta());
    await enabledFlowWithPending();
    await saveConnection('m1', { phoneNumberId: 'PN9', wabaId: 'W1' });
    await expectDisabled();
  });

  it('a failed verification disables the flow', async () => {
    await saveConnection('m1', input);
    await enabledFlowWithPending();
    await verifyConnection('m1', fakeMeta({ getPhoneNumber: vi.fn(async () => { throw new MetaApiError('x', { code: 190, httpStatus: 401 }); }) }));
    await expectDisabled();
  });

  it('a transient Meta error keeps VERIFIED status and the enabled flow', async () => {
    await saveConnection('m1', input);
    await verifyConnection('m1', fakeMeta());
    await enabledFlowWithPending();
    const v = await verifyConnection('m1', fakeMeta({ getPhoneNumber: vi.fn(async () => { throw new MetaApiError('Meta API error: HTTP 503', { code: null, httpStatus: 503 }); }) }));
    expect(v.status).toBe('VERIFIED');
    expect(v.lastError).toContain('503');
    expect((await loadFlowSettings('m1')).enabled).toBe(true);
    expect((await prisma.scheduledMessage.findFirstOrThrow()).status).toBe('PENDING');
  });

  it('corrupted app secret: getAppSecretForConnectionKey returns null', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await saveConnection('m1', input);
    const row = await prisma.whatsAppConnection.update({ where: { merchantId: 'm1' }, data: { appSecretEnc: 'garbage' } });
    expect(await getAppSecretForConnectionKey(row.connectionKey)).toBeNull();
    spy.mockRestore();
  });

  it('corrupted ciphertext: verifyConnection reports ERROR and disables the flow', async () => {
    await saveConnection('m1', input);
    await enabledFlowWithPending();
    await prisma.whatsAppConnection.update({ where: { merchantId: 'm1' }, data: { accessTokenEnc: 'v1:bad:bad:bad' } });
    const v = await verifyConnection('m1');
    expect(v).toMatchObject({ status: 'ERROR', lastError: 'Kimlik bilgileri çözülemedi' });
    await expectDisabled();
  });

  it('corrupted ciphertext: getMetaClientForMerchant returns null and marks ERROR', async () => {
    await saveConnection('m1', input);
    await verifyConnection('m1', fakeMeta());
    await enabledFlowWithPending();
    await prisma.whatsAppConnection.update({ where: { merchantId: 'm1' }, data: { accessTokenEnc: 'garbage' } });
    expect(await getMetaClientForMerchant('m1')).toBeNull();
    expect(await getConnectionView('m1')).toMatchObject({ status: 'ERROR', lastError: 'Kimlik bilgileri çözülemedi' });
    await expectDisabled();
  });
});

describe('markConnectionError', () => {
  it('sets ERROR, disables the flow and cancels pending messages', async () => {
    await saveConnection('m1', input);
    await saveFlowSettings('m1', { enabled: true, data: DEFAULT_FLOW_SETTINGS });
    const cart = await prisma.recoveryCart.create({
      data: { merchantId: 'm1', cartId: 'c1', totalPrice: 100, currencyCode: 'TRY', lastActivityDate: new Date(), status: 'TRACKING' },
    });
    await prisma.scheduledMessage.create({ data: { recoveryCartId: cart.id, merchantId: 'm1', stepIndex: 0, sendAt: new Date() } });

    await markConnectionError('m1', 'token expired');

    expect((await getConnectionView('m1'))).toMatchObject({ status: 'ERROR', lastError: 'token expired' });
    expect((await loadFlowSettings('m1')).enabled).toBe(false);
    expect((await prisma.scheduledMessage.findFirstOrThrow()).status).toBe('CANCELLED');
  });
});

describe('canEnableFlow', () => {
  const ready = { ikasWebhookRegistered: true };
  const view = (o: Partial<ConnectionView> = {}): ConnectionView => ({
    status: 'VERIFIED', phoneNumberId: 'PN1', wabaId: 'W1', accessTokenLast4: '1234', displayName: 'x', qualityRating: null,
    webhookUrl: 'u', verifyToken: 't', webhookVerified: true, webhookSigned: true, hasAppSecret: true, lastError: null, ...o,
  });
  const tpl = (name: TemplateView['name'], status: TemplateView['status']): TemplateView => ({ name, status, rejectedReason: null });
  const all = (status: TemplateView['status']): TemplateView[] => [tpl('sepet_hatirlatma_1', status), tpl('sepet_hatirlatma_2', status), tpl('sepet_indirim', status)];

  it('requires a verified connection', () => {
    expect(canEnableFlow(view({ status: 'ERROR' }), all('APPROVED'), DEFAULT_FLOW_SETTINGS, ready)).toEqual({ ok: false, reason: 'NOT_VERIFIED' });
  });
  it('requires a verified webhook', () => {
    expect(canEnableFlow(view({ webhookVerified: false }), all('APPROVED'), DEFAULT_FLOW_SETTINGS, ready)).toEqual({ ok: false, reason: 'WEBHOOK_NOT_VERIFIED' });
  });
  it('requires an App Secret and a signed Meta webhook', () => {
    expect(canEnableFlow(view({ hasAppSecret: false }), all('APPROVED'), DEFAULT_FLOW_SETTINGS, ready)).toEqual({ ok: false, reason: 'WEBHOOK_NOT_SIGNED' });
    expect(canEnableFlow(view({ webhookSigned: false }), all('APPROVED'), DEFAULT_FLOW_SETTINGS, ready)).toEqual({ ok: false, reason: 'WEBHOOK_NOT_SIGNED' });
  });
  it('requires used templates to be approved', () => {
    const t = all('APPROVED').map((x) => (x.name === 'sepet_indirim' ? { ...x, status: 'PENDING' as const } : x));
    expect(canEnableFlow(view(), t, DEFAULT_FLOW_SETTINGS, ready)).toEqual({ ok: false, reason: 'TEMPLATE_NOT_APPROVED' });
  });
  it('requires the discount fallback template when discount is enabled, but not otherwise', () => {
    const steps = [{ delayMinutes: 60, templateName: 'sepet_hatirlatma_1' as const, withDiscount: false }];
    const t = [tpl('sepet_hatirlatma_1', 'APPROVED'), tpl('sepet_hatirlatma_2', 'PENDING')];
    expect(canEnableFlow(view(), t, { ...DEFAULT_FLOW_SETTINGS, steps, discountEnabled: true }, ready)).toEqual({ ok: false, reason: 'TEMPLATE_NOT_APPROVED' });
    expect(canEnableFlow(view(), t, { ...DEFAULT_FLOW_SETTINGS, steps, discountEnabled: false }, ready)).toEqual({ ok: true });
  });
  it('requires the ikas order webhook to be registered', () => {
    expect(canEnableFlow(view(), all('APPROVED'), DEFAULT_FLOW_SETTINGS, { ikasWebhookRegistered: false })).toEqual({
      ok: false,
      reason: 'IKAS_WEBHOOK_MISSING',
    });
  });
  it('is ok when everything is ready', () => {
    expect(canEnableFlow(view(), all('APPROVED'), DEFAULT_FLOW_SETTINGS, { ikasWebhookRegistered: true })).toEqual({ ok: true });
  });
});

describe('syncTemplates', () => {
  it('submits missing templates, skips existing ones and stores statuses', async () => {
    const meta = fakeMeta({
      listTemplates: vi.fn(async () => [
        { id: 'R1', name: 'sepet_hatirlatma_1', language: 'tr', status: 'APPROVED', rejectedReason: null },
        { id: 'R2', name: 'sepet_hatirlatma_2', language: 'tr', status: 'REJECTED', rejectedReason: 'INVALID_FORMAT' },
      ]),
    });
    const views = await syncTemplates('m1', meta, true);

    expect(meta.createTemplate).toHaveBeenCalledTimes(1);
    expect(meta.createTemplate).toHaveBeenCalledWith(APP_TEMPLATES.sepet_indirim);
    const byName = Object.fromEntries(views.map((v) => [v.name, v]));
    expect(byName.sepet_hatirlatma_1.status).toBe('APPROVED');
    expect(meta.updateTemplate).toHaveBeenCalledWith('R2', APP_TEMPLATES.sepet_hatirlatma_2);
    expect(byName.sepet_hatirlatma_2).toMatchObject({ status: 'PENDING', rejectedReason: null });
    expect(byName.sepet_indirim.status).toBe('PENDING');
    const rows = await prisma.whatsAppTemplate.findMany({ where: { merchantId: 'm1' } });
    expect(rows).toHaveLength(3);
    expect(rows.find((r) => r.name === 'sepet_indirim')?.metaTemplateId).toBe('T1');
  });

  it('does not submit when submitMissing is false', async () => {
    const meta = fakeMeta();
    const views = await syncTemplates('m1', meta, false);
    expect(meta.createTemplate).not.toHaveBeenCalled();
    expect(views.every((v) => v.status === 'NOT_SUBMITTED')).toBe(true);
  });

  const rejected = () =>
    vi.fn(async () => [{ id: 'R2', name: 'sepet_hatirlatma_2', language: 'tr', status: 'REJECTED', rejectedReason: 'INVALID_FORMAT' }]);

  it('only reports a rejected template on a plain refresh', async () => {
    const meta = fakeMeta({ listTemplates: rejected() });
    const views = await syncTemplates('m1', meta, false);
    expect(meta.updateTemplate).not.toHaveBeenCalled();
    expect(views.find((v) => v.name === 'sepet_hatirlatma_2')).toMatchObject({ status: 'REJECTED', rejectedReason: 'INVALID_FORMAT' });
  });

  it('keeps REJECTED with the Meta error when the resubmission fails', async () => {
    const meta = fakeMeta({
      listTemplates: rejected(),
      updateTemplate: vi.fn(async () => {
        throw new MetaApiError('Meta API error: edit limit reached', { code: 100, httpStatus: 400 });
      }),
    });
    const views = await syncTemplates('m1', meta, true);
    expect(views.find((v) => v.name === 'sepet_hatirlatma_2')).toMatchObject({ status: 'REJECTED', rejectedReason: 'Meta API error: edit limit reached' });
  });

  it('does not edit paused or disabled templates', async () => {
    const meta = fakeMeta({
      listTemplates: vi.fn(async () => [{ id: 'R2', name: 'sepet_hatirlatma_2', language: 'tr', status: 'PAUSED', rejectedReason: null }]),
    });
    await syncTemplates('m1', meta, true);
    expect(meta.updateTemplate).not.toHaveBeenCalled();
  });
});
