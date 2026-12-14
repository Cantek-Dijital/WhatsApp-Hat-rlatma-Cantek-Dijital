import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret } from './secret-box';

const key = () => randomBytes(32).toString('base64');

describe('secret-box', () => {
  it('round-trips a secret and produces different ciphertext each time', () => {
    const k = key();
    const a = encryptSecret('EAAG-token', k);
    const b = encryptSecret('EAAG-token', k);
    expect(a).not.toBe(b);
    expect(a.startsWith('v1:')).toBe(true);
    expect(decryptSecret(a, k)).toBe('EAAG-token');
    expect(decryptSecret(b, k)).toBe('EAAG-token');
  });

  it('fails to decrypt with a different key', () => {
    const payload = encryptSecret('secret', key());
    expect(() => decryptSecret(payload, key())).toThrow();
  });

  it('rejects a key that is not 32 bytes without echoing it', () => {
    const bad = Buffer.from('short-key').toString('base64');
    expect(() => encryptSecret('x', bad)).toThrow(/32 bytes/);
    expect(() => encryptSecret('x', bad)).not.toThrow(bad);
  });

  it('rejects malformed payloads', () => {
    expect(() => decryptSecret('garbage', key())).toThrow();
  });
});
