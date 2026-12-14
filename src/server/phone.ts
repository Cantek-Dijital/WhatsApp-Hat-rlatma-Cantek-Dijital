// Turkish mobile numbers only (+905xxxxxxxxx). Anything else is not messageable.

export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('90') && digits.length === 12) {
    digits = digits.slice(2);
  } else if (digits.startsWith('0') && digits.length === 11) {
    digits = digits.slice(1);
  }
  return /^5\d{9}$/.test(digits) ? `+90${digits}` : null;
}

// "+905321234567" -> "+90 5** *** 45 67"
export function maskPhone(e164: string): string {
  const national = e164.replace(/\D/g, '').slice(-10);
  if (national.length !== 10) return '***';
  return `+90 ${national[0]}** *** ${national.slice(6, 8)} ${national.slice(8)}`;
}
