import { createHash } from 'crypto';

/**
 * Describes the shape of a configured secret without revealing it, so a misconfigured
 * deployment (empty value, pasted whitespace or quotes) can be diagnosed from the logs.
 */
export function describeSecret(value: string | undefined): {
  length: number;
  hasOuterWhitespace: boolean;
  hasQuotes: boolean;
  fingerprint: string;
} {
  const v = value ?? '';
  return {
    length: v.length,
    hasOuterWhitespace: v !== v.trim(),
    hasQuotes: /^["']|["']$/.test(v.trim()),
    // First 8 hex chars of SHA-256: enough to compare two deployments, useless for recovering the value.
    fingerprint: v ? createHash('sha256').update(v).digest('hex').slice(0, 8) : '',
  };
}
