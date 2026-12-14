import { describe, expect, it } from 'vitest';
import { DEFAULT_FLOW_SETTINGS } from './settings';
import { canReceiveDiscount, evaluateEligibility, type EligibilityInput } from './eligibility';

const base = (over: Partial<EligibilityInput> = {}): EligibilityInput => ({
  customerId: 'c1',
  customer: { id: 'c1', firstName: 'Ayşe', phone: '0532 123 45 67', smsSubscriptionStatus: 'SUBSCRIBED' },
  cartTotal: 1000,
  settings: DEFAULT_FLOW_SETTINGS,
  isOptedOut: () => false,
  ...over,
});

describe('evaluateEligibility', () => {
  it('returns GUEST when there is no customerId', () => {
    expect(evaluateEligibility(base({ customerId: null }))).toEqual({ ok: false, reason: 'GUEST' });
  });
  it('returns NO_PHONE when customer is missing', () => {
    expect(evaluateEligibility(base({ customer: null }))).toEqual({ ok: false, reason: 'NO_PHONE' });
  });
  it('returns NO_PHONE when phone is missing or unparseable', () => {
    const c = base().customer!;
    expect(evaluateEligibility(base({ customer: { ...c, phone: null } }))).toEqual({ ok: false, reason: 'NO_PHONE' });
    expect(evaluateEligibility(base({ customer: { ...c, phone: 'abc' } }))).toEqual({ ok: false, reason: 'NO_PHONE' });
  });
  it.each(['PENDING_CONFIRMATION', 'NOT_SUBSCRIBED', null])('returns NO_CONSENT for %s', (status) => {
    const c = base().customer!;
    expect(evaluateEligibility(base({ customer: { ...c, smsSubscriptionStatus: status } }))).toEqual({
      ok: false,
      reason: 'NO_CONSENT',
    });
  });
  it('returns OPTED_OUT when the phone is opted out', () => {
    expect(evaluateEligibility(base({ isOptedOut: (p) => p === '+905321234567' }))).toEqual({
      ok: false,
      reason: 'OPTED_OUT',
    });
  });
  it('returns BELOW_MIN under minCartTotal and accepts the exact minimum', () => {
    const settings = { ...DEFAULT_FLOW_SETTINGS, minCartTotal: 500 };
    expect(evaluateEligibility(base({ settings, cartTotal: 499.99 }))).toEqual({ ok: false, reason: 'BELOW_MIN' });
    expect(evaluateEligibility(base({ settings, cartTotal: 500 }))).toEqual({ ok: true, phone: '+905321234567' });
  });
  it('returns ok with normalized phone when everything passes', () => {
    expect(evaluateEligibility(base())).toEqual({ ok: true, phone: '+905321234567' });
  });
  it('checks in order: GUEST before NO_PHONE, NO_CONSENT before OPTED_OUT before BELOW_MIN', () => {
    const settings = { ...DEFAULT_FLOW_SETTINGS, minCartTotal: 500 };
    const c = base().customer!;
    expect(evaluateEligibility(base({ customerId: null, customer: null }))).toEqual({ ok: false, reason: 'GUEST' });
    expect(
      evaluateEligibility(base({ customer: { ...c, smsSubscriptionStatus: null }, isOptedOut: () => true })),
    ).toEqual({ ok: false, reason: 'NO_CONSENT' });
    expect(evaluateEligibility(base({ settings, cartTotal: 1, isOptedOut: () => true }))).toEqual({
      ok: false,
      reason: 'OPTED_OUT',
    });
  });
});

describe('canReceiveDiscount', () => {
  const now = new Date('2026-12-14T12:00:00Z');
  const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);
  it('allows when never granted', () => expect(canReceiveDiscount(null, now, 30)).toBe(true));
  it('denies 29 days after', () => expect(canReceiveDiscount(daysAgo(29), now, 30)).toBe(false));
  it('allows exactly 30 days after', () => expect(canReceiveDiscount(daysAgo(30), now, 30)).toBe(true));
});
