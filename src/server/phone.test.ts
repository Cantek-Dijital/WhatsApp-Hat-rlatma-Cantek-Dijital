import { describe, expect, it } from 'vitest';
import { maskPhone, normalizePhone } from './phone';

describe('normalizePhone', () => {
  it.each([
    ['0532 123 45 67', '+905321234567'],
    ['+90 532 123 45 67', '+905321234567'],
    ['5321234567', '+905321234567'],
    ['905321234567', '+905321234567'],
    ['(0532) 123-45-67', '+905321234567'],
  ])('normalizes %s', (raw, e164) => {
    expect(normalizePhone(raw)).toBe(e164);
  });

  it.each(['', null, undefined, '12345', '+4915112345678', '0212 123 45 67'])(
    'rejects %s',
    (raw) => {
      expect(normalizePhone(raw)).toBeNull();
    },
  );
});

describe('maskPhone', () => {
  it('masks a phone', () => {
    expect(maskPhone('+905321234567')).toBe('+90 5** *** 45 67');
  });
});
