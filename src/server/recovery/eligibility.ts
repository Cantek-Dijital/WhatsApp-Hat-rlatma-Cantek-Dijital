import { normalizePhone } from '../phone';
import type { FlowSettingsData } from './settings';

export type CustomerSnapshot = {
  id: string;
  firstName: string | null;
  phone: string | null;
  smsSubscriptionStatus: string | null;
};

export type EligibilityInput = {
  customerId: string | null;
  customer: CustomerSnapshot | null;
  cartTotal: number;
  settings: FlowSettingsData;
  isOptedOut: (phoneE164: string) => boolean;
};

export type EligibilityResult =
  | { ok: true; phone: string }
  | { ok: false; reason: 'GUEST' | 'NO_PHONE' | 'NO_CONSENT' | 'BELOW_MIN' | 'OPTED_OUT' };

export function evaluateEligibility(input: EligibilityInput): EligibilityResult {
  if (!input.customerId) return { ok: false, reason: 'GUEST' };
  const phone = normalizePhone(input.customer?.phone);
  if (!input.customer || !phone) return { ok: false, reason: 'NO_PHONE' };
  if (input.customer.smsSubscriptionStatus !== 'SUBSCRIBED') return { ok: false, reason: 'NO_CONSENT' };
  if (input.isOptedOut(phone)) return { ok: false, reason: 'OPTED_OUT' };
  const min = input.settings.minCartTotal;
  if (min !== null && input.cartTotal < min) return { ok: false, reason: 'BELOW_MIN' };
  return { ok: true, phone };
}

export function canReceiveDiscount(lastGrantAt: Date | null, now: Date, cooldownDays: number): boolean {
  if (!lastGrantAt) return true;
  return now.getTime() - lastGrantAt.getTime() >= cooldownDays * 86_400_000;
}
