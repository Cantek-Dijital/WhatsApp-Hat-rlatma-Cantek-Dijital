import { NextRequest } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { flowSettingsSchema, loadFlowSettings, saveFlowSettings } from '@/server/recovery/settings';
import { canEnableFlow, getConnectionView, getStoredTemplates } from '@/server/whatsapp/connection';
import { authenticate, fail, ok, serverError } from '../route-helpers';

const bodySchema = z.object({ enabled: z.boolean(), data: flowSettingsSchema });

/** Whether ikas accepted our order/created webhook (the tick keeps retrying until it does). */
async function isIkasWebhookRegistered(merchantId: string): Promise<boolean> {
  const merchant = await prisma.merchant.findUnique({ where: { id: merchantId }, select: { webhooksRegisteredAt: true } });
  return Boolean(merchant?.webhooksRegisteredAt);
}

export async function GET(request: NextRequest) {
  const auth = await authenticate(request);
  if (auth.response) return auth.response;
  const { user } = auth;
  try {
    const [{ enabled, data }, ikasWebhookRegistered] = await Promise.all([
      loadFlowSettings(user.merchantId),
      isIkasWebhookRegistered(user.merchantId),
    ]);
    return ok({ enabled, data, ikasWebhookRegistered });
  } catch (error) {
    return serverError('get settings', error);
  }
}

export async function PUT(request: NextRequest) {
  const auth = await authenticate(request);
  if (auth.response) return auth.response;
  const { user } = auth;
  try {
    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return fail(400, 'Geçersiz ayarlar');
    const { enabled, data } = parsed.data;

    const ikasWebhookRegistered = await isIkasWebhookRegistered(user.merchantId);
    if (enabled) {
      const [view, templates] = await Promise.all([
        getConnectionView(user.merchantId),
        getStoredTemplates(user.merchantId),
      ]);
      const check = canEnableFlow(view, templates, data, { ikasWebhookRegistered });
      if (!check.ok) return fail(409, 'Akış etkinleştirilemedi', { reason: check.reason });
    }

    await saveFlowSettings(user.merchantId, { enabled, data });
    return ok({ enabled, data, ikasWebhookRegistered });
  } catch (error) {
    return serverError('save settings', error);
  }
}
