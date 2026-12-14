import { NextRequest } from 'next/server';
import { verifyConnection } from '@/server/whatsapp/connection';
import { authenticate, fail, ok, serverError } from '../../route-helpers';

export async function POST(request: NextRequest) {
  const user = authenticate(request);
  if (!user) return fail(401, 'Unauthorized');
  try {
    return ok(await verifyConnection(user.merchantId));
  } catch (error) {
    return serverError('verify whatsapp connection', error);
  }
}
