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

  it('round-trips non-ASCII text', () => {
    const k = key();
    expect(decryptSecret(encryptSecret('Çağrı şifre İ', k), k)).toBe('Çağrı şifre İ');
  });

  const tamper = (payload: string, index: number): string => {
    const parts = payload.split(':');
    const buf = Buffer.from(parts[index], 'base64');
    buf[0] ^= 0xff;
    parts[index] = buf.toString('base64');
    return parts.join(':');
  };

  it('throws when the ciphertext is tampered', () => {
    const k = key();
    expect(() => decryptSecret(tamper(encryptSecret('secret', k), 3), k)).toThrow();
  });

  it('throws when the tag is tampered', () => {
    const k = key();
    expect(() => decryptSecret(tamper(encryptSecret('secret', k), 2), k)).toThrow();
  });

  it('throws on wrong version prefix or part count', () => {
    const k = key();
    const payload = encryptSecret('secret', k);
    expect(() => decryptSecret(payload.replace(/^v1/, 'v2'), k)).toThrow();
    expect(() => decryptSecret(payload + ':extra', k)).toThrow();
    expect(() => decryptSecret(payload.split(':').slice(0, 3).join(':'), k)).toThrow();
  });

  it('throws on wrong iv or tag length', () => {
    const k = key();
    const [v, iv, tag, data] = encryptSecret('secret', k).split(':');
    const short = Buffer.alloc(8).toString('base64');
    expect(() => decryptSecret([v, short, tag, data].join(':'), k)).toThrow(/Invalid encrypted payload/);
    expect(() => decryptSecret([v, iv, short, data].join(':'), k)).toThrow(/Invalid encrypted payload/);
  });
});
