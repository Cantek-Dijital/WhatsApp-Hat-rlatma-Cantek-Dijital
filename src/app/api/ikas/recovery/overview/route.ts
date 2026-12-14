import { NextRequest } from 'next/server';
import { getOverviewStats } from '@/server/recovery/stats';
import { authenticate, ok, serverError } from '../route-helpers';

export async function GET(request: NextRequest) {
  const auth = await authenticate(request);
  if (auth.response) return auth.response;
  const { user } = auth;
  try {
    return ok(await getOverviewStats(user.merchantId, new Date()));
  } catch (error) {
    return serverError('overview', error);
  }
}
