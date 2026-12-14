import { describe, expect, it } from 'vitest';
import { computeStepSendAt, shiftOutOfQuietHours } from './schedule';

const TZ = 'Europe/Istanbul';
const q = { start: '21:00', end: '09:00' };
const iso = (d: Date) => d.toISOString();

describe('shiftOutOfQuietHours', () => {
  it('leaves a time outside quiet hours unchanged', () =>
    expect(iso(shiftOutOfQuietHours(new Date('2026-12-14T12:00:00+03:00'), q, TZ))).toBe('2026-12-14T09:00:00.000Z'));
  it('moves an evening time to next morning', () =>
    expect(iso(shiftOutOfQuietHours(new Date('2026-12-14T22:30:00+03:00'), q, TZ))).toBe('2026-12-15T06:00:00.000Z'));
  it('moves an after-midnight time to the same morning', () =>
    expect(iso(shiftOutOfQuietHours(new Date('2026-12-15T02:00:00+03:00'), q, TZ))).toBe('2026-12-15T06:00:00.000Z'));
  it('treats start as inclusive and end as exclusive', () => {
    expect(iso(shiftOutOfQuietHours(new Date('2026-12-14T21:00:00+03:00'), q, TZ))).toBe('2026-12-15T06:00:00.000Z');
    expect(iso(shiftOutOfQuietHours(new Date('2026-12-14T09:00:00+03:00'), q, TZ))).toBe('2026-12-14T06:00:00.000Z');
  });
  it('supports a same-day window like 13:00-14:00', () => {
    const w = { start: '13:00', end: '14:00' };
    expect(iso(shiftOutOfQuietHours(new Date('2026-12-14T13:30:00+03:00'), w, TZ))).toBe('2026-12-14T11:00:00.000Z');
    expect(iso(shiftOutOfQuietHours(new Date('2026-12-14T14:00:00+03:00'), w, TZ))).toBe('2026-12-14T11:00:00.000Z');
  });
  it('returns the input when quiet hours are null', () => {
    const d = new Date('2026-12-14T23:00:00+03:00');
    expect(shiftOutOfQuietHours(d, null, TZ)).toBe(d);
  });
  it('handles month boundaries', () =>
    expect(iso(shiftOutOfQuietHours(new Date('2026-12-31T23:00:00+03:00'), q, TZ))).toBe('2027-01-01T06:00:00.000Z'));
});

describe('computeStepSendAt', () => {
  it('adds the step delay then shifts', () =>
    expect(
      iso(
        computeStepSendAt(
          new Date('2026-12-14T20:30:00+03:00'),
          { delayMinutes: 60, templateName: 'sepet_hatirlatma_1', withDiscount: false },
          q,
          TZ,
        ),
      ),
    ).toBe('2026-12-15T06:00:00.000Z'));
});
