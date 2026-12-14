import { NextRequest } from 'next/server';
import { verifyConnection } from '@/server/whatsapp/connection';
import { authenticate, ok, serverError } from '../../route-helpers';

export async function POST(request: NextRequest) {
  const auth = await authenticate(request);
  if (auth.response) return auth.response;
  const { user } = auth;
  try {
    return ok(await verifyConnection(user.merchantId));
  } catch (error) {
    return serverError('verify whatsapp connection', error);
  }
}
