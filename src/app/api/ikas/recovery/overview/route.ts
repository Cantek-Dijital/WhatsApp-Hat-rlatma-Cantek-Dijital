import { NextRequest } from 'next/server';
import { getOverviewStats } from '@/server/recovery/stats';
import { authenticate, fail, ok, serverError } from '../route-helpers';

export async function GET(request: NextRequest) {
  const user = authenticate(request);
  if (!user) return fail(401, 'Unauthorized');
  try {
    return ok(await getOverviewStats(user.merchantId, new Date()));
  } catch (error) {
    return serverError('overview', error);
  }
}
