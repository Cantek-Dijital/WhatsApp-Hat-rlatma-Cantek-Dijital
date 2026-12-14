import { NextRequest } from 'next/server';
import { z } from 'zod';
import { getConnectionView, saveConnection } from '@/server/whatsapp/connection';
import { authenticate, fail, ok, serverError } from '../route-helpers';

const bodySchema = z.object({
  phoneNumberId: z.string().trim().min(1).max(64),
  wabaId: z.string().trim().min(1).max(64),
  accessToken: z.string().max(1000).optional(),
  appSecret: z.string().max(200).optional(),
});

export async function GET(request: NextRequest) {
  const auth = await authenticate(request);
  if (auth.response) return auth.response;
  const { user } = auth;
  try {
    return ok(await getConnectionView(user.merchantId));
  } catch (error) {
    return serverError('get whatsapp connection', error);
  }
}

export async function PUT(request: NextRequest) {
  const auth = await authenticate(request);
  if (auth.response) return auth.response;
  const { user } = auth;
  try {
    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return fail(400, 'Geçersiz istek');
    return ok(await saveConnection(user.merchantId, parsed.data));
  } catch (error) {
    return serverError('save whatsapp connection', error);
  }
}
