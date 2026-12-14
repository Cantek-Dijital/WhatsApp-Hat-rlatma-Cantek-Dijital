import { NextRequest } from 'next/server';
import { listHistory } from '@/server/recovery/stats';
import { authenticate, fail, ok, serverError } from '../route-helpers';

export async function GET(request: NextRequest) {
  const user = authenticate(request);
  if (!user) return fail(401, 'Unauthorized');
  try {
    const raw = Number(request.nextUrl.searchParams.get('page') ?? '1');
    const page = Number.isFinite(raw) && raw >= 1 ? Math.min(Math.floor(raw), 10_000) : 1;
    return ok(await listHistory(user.merchantId, page));
  } catch (error) {
    return serverError('history', error);
  }
}
