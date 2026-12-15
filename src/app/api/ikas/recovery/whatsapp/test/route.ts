import { NextRequest } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { cartUrl } from '@/server/ikas/mappers';
import { normalizePhone } from '@/server/phone';
import { getMetaClientForMerchant, getStoredTemplates } from '@/server/whatsapp/connection';
import { MetaApiError, metaErrorSummary } from '@/server/whatsapp/meta-client';
import { buildTemplateParams } from '@/server/whatsapp/templates';
import { authenticate, fail, ok, serverError } from '../../route-helpers';

const bodySchema = z.object({ phone: z.string().min(1).max(40) });

export async function POST(request: NextRequest) {
  const auth = await authenticate(request);
  if (auth.response) return auth.response;
  const { user } = auth;
  try {
    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    const to = parsed.success ? normalizePhone(parsed.data.phone) : null;
    if (!to) return fail(400, 'Geçerli bir cep telefonu numarası girin');

    const [client, merchant] = await Promise.all([
      getMetaClientForMerchant(user.merchantId),
      prisma.merchant.findUnique({ where: { id: user.merchantId } }),
    ]);
    if (!client || !merchant) return fail(409, 'WhatsApp bağlantısı doğrulanmamış');

    const templates = await getStoredTemplates(user.merchantId);
    const approved = templates.find((t) => t.name === 'sepet_hatirlatma_1')?.status === 'APPROVED';

    try {
      if (approved) {
        const bodyParams = buildTemplateParams(
          'sepet_hatirlatma_1',
          {
            firstName: 'Test',
            storeName: merchant.storeName,
            productSummary: 'Örnek Ürün',
            cartUrl: cartUrl(merchant.storefrontUrl, merchant.storeName),
          },
          merchant.timezone,
        );
        await client.sendTemplate({ to, name: 'sepet_hatirlatma_1', language: 'tr', bodyParams, optOutPayload: 'OPT_OUT' });
      } else {
        await client.sendTemplate({ to, name: 'hello_world', language: 'en_US', bodyParams: [], optOutPayload: null });
      }
    } catch (error) {
      if (error instanceof MetaApiError) {
        const summary = metaErrorSummary(error);
        console.error(`[recovery] send test message (${approved ? 'sepet_hatirlatma_1' : 'hello_world'}): ${summary}`);
        return fail(502, `Meta yanıtı: ${summary}`);
      }
      throw error;
    }
    return ok({ sent: true, template: approved ? 'sepet_hatirlatma_1' : 'hello_world' });
  } catch (error) {
    return serverError('send test message', error);
  }
}
