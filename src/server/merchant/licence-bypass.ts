/**
 * Test-only escape hatch: stores listed in LICENCE_BYPASS_STORES (comma-separated ikas store names)
 * are treated as licensed even without an ikas subscription. Empty or unset means no store is bypassed.
 * Remove the variable before going live.
 */
export function isLicenceBypassed(storeName: string | null | undefined, raw = process.env.LICENCE_BYPASS_STORES): boolean {
  if (!storeName || !raw) return false;
  const wanted = storeName.trim().toLowerCase();
  if (!wanted) return false;
  return raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .some((s) => s !== '' && s === wanted);
}
