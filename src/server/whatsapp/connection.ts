import { randomBytes } from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { serverConfig } from '@/server/config';
import { decryptSecret, encryptSecret } from '@/server/crypto/secret-box';
import { loadFlowSettings, saveFlowSettings, type FlowSettingsData } from '@/server/recovery/settings';
import { createMetaClient, MetaApiError, type MetaClient } from './meta-client';
import { APP_TEMPLATES, type AppTemplateName } from './templates';

export type ConnectionView = {
  status: 'NOT_CONNECTED' | 'VERIFIED' | 'ERROR';
  phoneNumberId: string | null;
  wabaId: string | null;
  accessTokenLast4: string | null;
  displayName: string | null;
  qualityRating: string | null;
  webhookUrl: string;
  verifyToken: string;
  webhookVerified: boolean;
  hasAppSecret: boolean;
  lastError: string | null;
};

export type TemplateView = {
  name: AppTemplateName;
  status: 'NOT_SUBMITTED' | 'PENDING' | 'APPROVED' | 'REJECTED';
  rejectedReason: string | null;
};

const MAX_ERROR_LENGTH = 500;

function toView(row: {
  status: ConnectionView['status'];
  phoneNumberId: string | null;
  wabaId: string | null;
  accessTokenLast4: string | null;
  displayName: string | null;
  qualityRating: string | null;
  connectionKey: string;
  verifyToken: string;
  webhookVerifiedAt: Date | null;
  appSecretEnc: string | null;
  lastError: string | null;
}): ConnectionView {
  return {
    status: row.status,
    phoneNumberId: row.phoneNumberId,
    wabaId: row.wabaId,
    accessTokenLast4: row.accessTokenLast4,
    displayName: row.displayName,
    qualityRating: row.qualityRating,
    webhookUrl: `${serverConfig.deployUrl}/api/webhooks/whatsapp/${row.connectionKey}`,
    verifyToken: row.verifyToken,
    webhookVerified: row.webhookVerifiedAt !== null,
    hasAppSecret: row.appSecretEnc !== null,
    lastError: row.lastError,
  };
}

async function getOrCreateRow(merchantId: string) {
  const existing = await prisma.whatsAppConnection.findUnique({ where: { merchantId } });
  if (existing) return existing;
  try {
    return await prisma.whatsAppConnection.create({
      data: {
        merchantId,
        connectionKey: randomBytes(32).toString('base64url'),
        verifyToken: randomBytes(24).toString('base64url'),
      },
    });
  } catch {
    // Concurrent first read: another request created the row.
    return prisma.whatsAppConnection.findUniqueOrThrow({ where: { merchantId } });
  }
}

export async function getConnectionView(merchantId: string): Promise<ConnectionView> {
  return toView(await getOrCreateRow(merchantId));
}

export async function saveConnection(
  merchantId: string,
  input: { phoneNumberId: string; wabaId: string; accessToken?: string; appSecret?: string },
): Promise<ConnectionView> {
  const row = await getOrCreateRow(merchantId);
  const phoneNumberId = input.phoneNumberId.trim();
  const wabaId = input.wabaId.trim();
  const accessToken = input.accessToken?.trim() || null;
  const appSecret = input.appSecret?.trim() || null;

  let tokenChanged = false;
  if (accessToken) {
    try {
      tokenChanged = !row.accessTokenEnc || decryptSecret(row.accessTokenEnc) !== accessToken;
    } catch {
      tokenChanged = true;
    }
  }
  const credentialsChanged = row.phoneNumberId !== phoneNumberId || row.wabaId !== wabaId || tokenChanged;

  const updated = await prisma.whatsAppConnection.update({
    where: { merchantId },
    data: {
      phoneNumberId,
      wabaId,
      ...(accessToken ? { accessTokenEnc: encryptSecret(accessToken), accessTokenLast4: accessToken.slice(-4) } : {}),
      ...(appSecret ? { appSecretEnc: encryptSecret(appSecret) } : {}),
      ...(credentialsChanged
        ? { status: 'NOT_CONNECTED', displayName: null, qualityRating: null, lastVerifiedAt: null, lastError: null }
        : {}),
    },
  });
  if (credentialsChanged) await disableFlow(merchantId);
  return toView(updated);
}

function safeErrorMessage(error: unknown): string {
  const message = error instanceof MetaApiError ? error.message : 'Meta bağlantısı doğrulanamadı';
  return message.slice(0, MAX_ERROR_LENGTH);
}

export async function verifyConnection(merchantId: string, client?: MetaClient): Promise<ConnectionView> {
  const row = await getOrCreateRow(merchantId);
  let meta = client ?? null;
  if (!meta) {
    if (!row.phoneNumberId || !row.wabaId || !row.accessTokenEnc) {
      await markConnectionError(merchantId, 'Telefon numarası kimliği, WABA kimliği ve erişim anahtarı gerekli');
      return getConnectionView(merchantId);
    }
    let accessToken: string;
    try {
      accessToken = decryptSecret(row.accessTokenEnc);
    } catch {
      await markConnectionError(merchantId, DECRYPT_FAILED);
      return getConnectionView(merchantId);
    }
    meta = createMetaClient({ phoneNumberId: row.phoneNumberId, wabaId: row.wabaId, accessToken });
  }

  try {
    const info = await meta.getPhoneNumber();
    const updated = await prisma.whatsAppConnection.update({
      where: { merchantId },
      data: {
        status: 'VERIFIED',
        displayName: info.verifiedName || info.displayPhoneNumber || null,
        qualityRating: info.qualityRating,
        lastVerifiedAt: new Date(),
        lastError: null,
      },
    });
    return toView(updated);
  } catch (error) {
    if (error instanceof MetaApiError && error.isTransient) {
      // Transient Meta problem (5xx, timeout, network, rate limit): keep status and flow, let the merchant retry.
      const updated = await prisma.whatsAppConnection.update({
        where: { merchantId },
        data: { lastError: safeErrorMessage(error) },
      });
      return toView(updated);
    }
    await markConnectionError(merchantId, safeErrorMessage(error));
    return getConnectionView(merchantId);
  }
}

export async function getMetaClientForMerchant(merchantId: string): Promise<MetaClient | null> {
  const row = await prisma.whatsAppConnection.findUnique({ where: { merchantId } });
  if (!row || row.status !== 'VERIFIED' || !row.phoneNumberId || !row.wabaId || !row.accessTokenEnc) return null;
  let accessToken: string;
  try {
    accessToken = decryptSecret(row.accessTokenEnc);
  } catch {
    await markConnectionError(merchantId, DECRYPT_FAILED);
    return null;
  }
  return createMetaClient({ phoneNumberId: row.phoneNumberId, wabaId: row.wabaId, accessToken });
}

export async function getAppSecretForConnectionKey(
  connectionKey: string,
): Promise<{ merchantId: string; appSecret: string | null; verifyToken: string } | null> {
  const row = await prisma.whatsAppConnection.findUnique({ where: { connectionKey } });
  if (!row) return null;
  let appSecret: string | null = null;
  if (row.appSecretEnc) {
    try {
      appSecret = decryptSecret(row.appSecretEnc);
    } catch {
      // Treated as "no secret": the webhook then fails signature verification.
      console.error('[whatsapp] app secret could not be decrypted for a connection');
      return null;
    }
  }
  return { merchantId: row.merchantId, appSecret, verifyToken: row.verifyToken };
}

async function disableFlow(merchantId: string): Promise<void> {
  const current = await loadFlowSettings(merchantId);
  if (current.enabled) await saveFlowSettings(merchantId, { enabled: false, data: current.data });
}

export async function markConnectionError(merchantId: string, reason: string): Promise<void> {
  await prisma.whatsAppConnection.updateMany({
    where: { merchantId },
    data: { status: 'ERROR', lastError: reason.slice(0, MAX_ERROR_LENGTH) },
  });
  await disableFlow(merchantId);
}

const DECRYPT_FAILED = 'Kimlik bilgileri çözülemedi';

type TemplateRowStatus = TemplateView['status'];

function mapMetaStatus(status: string): TemplateRowStatus {
  switch (status.toUpperCase()) {
    case 'APPROVED':
      return 'APPROVED';
    case 'PENDING':
    case 'IN_APPEAL':
      return 'PENDING';
    case 'REJECTED':
    case 'DISABLED':
    case 'PAUSED':
      return 'REJECTED';
    default:
      return 'PENDING';
  }
}

export async function syncTemplates(
  merchantId: string,
  client: MetaClient,
  submitMissing: boolean,
): Promise<TemplateView[]> {
  const names = Object.keys(APP_TEMPLATES) as AppTemplateName[];
  const remote = await client.listTemplates(names);
  const views: TemplateView[] = [];

  for (const name of names) {
    const def = APP_TEMPLATES[name];
    const found = remote.find((t) => t.name === name && t.language === def.language);
    let status: TemplateRowStatus = 'NOT_SUBMITTED';
    let metaTemplateId: string | null = null;
    let rejectedReason: string | null = null;

    if (found) {
      status = mapMetaStatus(found.status);
      metaTemplateId = found.id || null;
      rejectedReason = status === 'REJECTED' ? (found.rejectedReason ?? found.status) : null;
    } else if (submitMissing) {
      try {
        const created = await client.createTemplate(def);
        status = mapMetaStatus(created.status);
        metaTemplateId = created.id || null;
      } catch (error) {
        rejectedReason = safeErrorMessage(error);
      }
    }

    await prisma.whatsAppTemplate.upsert({
      where: { merchantId_name_language: { merchantId, name, language: def.language } },
      create: { merchantId, name, language: def.language, metaStatus: status, metaTemplateId, rejectedReason },
      update: { metaStatus: status, metaTemplateId, rejectedReason },
    });
    views.push({ name, status, rejectedReason });
  }
  return views;
}

/** Reads the stored template statuses without calling Meta. */
export async function getStoredTemplates(merchantId: string): Promise<TemplateView[]> {
  const rows = await prisma.whatsAppTemplate.findMany({ where: { merchantId } });
  return (Object.keys(APP_TEMPLATES) as AppTemplateName[]).map((name) => {
    const row = rows.find((r) => r.name === name && r.language === APP_TEMPLATES[name].language);
    return { name, status: row?.metaStatus ?? 'NOT_SUBMITTED', rejectedReason: row?.rejectedReason ?? null };
  });
}

export function canEnableFlow(
  view: ConnectionView,
  templates: TemplateView[],
  settings: FlowSettingsData,
): { ok: true } | { ok: false; reason: 'NOT_VERIFIED' | 'WEBHOOK_NOT_VERIFIED' | 'TEMPLATE_NOT_APPROVED' } {
  if (view.status !== 'VERIFIED') return { ok: false, reason: 'NOT_VERIFIED' };
  if (!view.webhookVerified) return { ok: false, reason: 'WEBHOOK_NOT_VERIFIED' };

  const needed = new Set<AppTemplateName>(settings.steps.map((s) => s.templateName));
  if (settings.discountEnabled) needed.add('sepet_hatirlatma_2');
  for (const name of needed) {
    if (templates.find((t) => t.name === name)?.status !== 'APPROVED') {
      return { ok: false, reason: 'TEMPLATE_NOT_APPROVED' };
    }
  }
  return { ok: true };
}
