/**
 * Describes the shape of a configured secret without revealing it, so a misconfigured
 * deployment (empty value, pasted whitespace or quotes) can be diagnosed from the logs.
 */
export function describeSecret(value: string | undefined): {
  length: number;
  hasOuterWhitespace: boolean;
  hasQuotes: boolean;
} {
  const v = value ?? '';
  return {
    length: v.length,
    hasOuterWhitespace: v !== v.trim(),
    hasQuotes: /^["']|["']$/.test(v.trim()),
  };
}
