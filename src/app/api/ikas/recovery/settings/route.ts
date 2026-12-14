import { NextRequest } from 'next/server';
import { z } from 'zod';
import { flowSettingsSchema, loadFlowSettings, saveFlowSettings } from '@/server/recovery/settings';
import { canEnableFlow, getConnectionView, getStoredTemplates } from '@/server/whatsapp/connection';
import { authenticate, fail, ok, serverError } from '../route-helpers';

const bodySchema = z.object({ enabled: z.boolean(), data: flowSettingsSchema });

export async function GET(request: NextRequest) {
  const user = authenticate(request);
  if (!user) return fail(401, 'Unauthorized');
  try {
    const { enabled, data } = await loadFlowSettings(user.merchantId);
    return ok({ enabled, data });
  } catch (error) {
    return serverError('get settings', error);
  }
}

export async function PUT(request: NextRequest) {
  const user = authenticate(request);
  if (!user) return fail(401, 'Unauthorized');
  try {
    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return fail(400, 'Geçersiz ayarlar');
    const { enabled, data } = parsed.data;

    if (enabled) {
      const [view, templates] = await Promise.all([
        getConnectionView(user.merchantId),
        getStoredTemplates(user.merchantId),
      ]);
      const check = canEnableFlow(view, templates, data);
      if (!check.ok) return fail(409, 'Akış etkinleştirilemedi', { reason: check.reason });
    }

    await saveFlowSettings(user.merchantId, { enabled, data });
    return ok({ enabled, data });
  } catch (error) {
    return serverError('save settings', error);
  }
}
