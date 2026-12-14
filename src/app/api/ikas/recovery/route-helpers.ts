import { NextResponse, type NextRequest } from 'next/server';
import { getUserFromRequest } from '@/lib/auth-helpers';

export function ok<T>(data: T) {
  return NextResponse.json({ data });
}

export function fail(statusCode: number, message: string, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: { statusCode, message, ...extra } }, { status: statusCode });
}

/** merchantId comes only from the verified JWT. */
export function authenticate(request: NextRequest): { merchantId: string; authorizedAppId: string } | null {
  return getUserFromRequest(request);
}

export function serverError(context: string, error: unknown, message = 'İşlem tamamlanamadı') {
  // Log only the message: error objects could carry request details.
  console.error(`[recovery] ${context}:`, error instanceof Error ? error.message : 'unknown error');
  return fail(500, message);
}
