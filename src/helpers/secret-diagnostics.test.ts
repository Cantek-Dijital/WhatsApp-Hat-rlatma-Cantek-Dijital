import { describe, expect, it } from 'vitest';
import { describeSecret } from './secret-diagnostics';

describe('describeSecret', () => {
  it('reports length only for a clean value', () => {
    expect(describeSecret('abc')).toEqual({ length: 3, hasOuterWhitespace: false, hasQuotes: false });
  });
  it('flags pasted whitespace and quotes', () => {
    expect(describeSecret(' "abc"\n')).toEqual({ length: 7, hasOuterWhitespace: true, hasQuotes: true });
  });
  it('treats a missing value as empty', () => {
    expect(describeSecret(undefined)).toEqual({ length: 0, hasOuterWhitespace: false, hasQuotes: false });
  });
});
