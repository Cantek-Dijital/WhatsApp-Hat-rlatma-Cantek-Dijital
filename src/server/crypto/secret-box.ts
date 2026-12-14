import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { serverConfig } from '../config';

const VERSION = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;

function resolveKey(keyB64?: string): Buffer {
  const key = Buffer.from(keyB64 ?? serverConfig.encryptionKey, 'base64');
  if (key.length !== 32) {
    throw new Error('Encryption key must be 32 bytes (base64-encoded)');
  }
  return key;
}

export function encryptSecret(plain: string, keyB64?: string): string {
  const key = resolveKey(keyB64);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString('base64'), tag.toString('base64'), encrypted.toString('base64')].join(
    ':',
  );
}

export function decryptSecret(payload: string, keyB64?: string): string {
  const key = resolveKey(keyB64);
  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== VERSION) {
    throw new Error('Invalid encrypted payload format');
  }
  const iv = Buffer.from(parts[1], 'base64');
  const tag = Buffer.from(parts[2], 'base64');
  const data = Buffer.from(parts[3], 'base64');
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
    throw new Error('Invalid encrypted payload format');
  }
  const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}
