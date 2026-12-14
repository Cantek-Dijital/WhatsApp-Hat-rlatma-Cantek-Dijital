import { NextRequest } from 'next/server';
import { getMetaClientForMerchant, getStoredTemplates, syncTemplates } from '@/server/whatsapp/connection';
import { MetaApiError } from '@/server/whatsapp/meta-client';
import { authenticate, fail, ok, serverError } from '../route-helpers';

/** GET refreshes statuses from Meta (without submitting); POST also submits missing templates. */
async function run(request: NextRequest, submitMissing: boolean) {
  const auth = await authenticate(request);
  if (auth.response) return auth.response;
  const { user } = auth;
  try {
    const client = await getMetaClientForMerchant(user.merchantId);
    if (!client) {
      if (submitMissing) return fail(409, 'WhatsApp bağlantısı doğrulanmamış');
      return ok(await getStoredTemplates(user.merchantId));
    }
    return ok(await syncTemplates(user.merchantId, client, submitMissing));
  } catch (error) {
    if (error instanceof MetaApiError) return fail(502, 'Şablon durumu Meta üzerinden alınamadı');
    return serverError('templates', error);
  }
}

export const GET = (request: NextRequest) => run(request, false);
export const POST = (request: NextRequest) => run(request, true);
