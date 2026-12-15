/**
 * Turns user input into an international number with digits only (E.164 without the "+").
 * Returns null when the input can't be a phone number.
 *
 *   normalizePhone('012-345 6789', '60')  -> '60123456789'
 *   normalizePhone('+60 12 345 6789')     -> '60123456789'
 */
export function normalizePhone(input, defaultCountryCode = '60') {
  if (typeof input !== 'string' && typeof input !== 'number') return null;
  let s = String(input).trim();
  if (s.length === 0 || s.length > 32) return null;
  if (/[^\d+\s\-().]/.test(s)) return null;

  const hasPlus = s.startsWith('+');
  let digits = s.replace(/\D/g, '');
  if (!hasPlus && digits.startsWith('00')) digits = digits.slice(2);
  else if (!hasPlus && digits.startsWith('0')) digits = defaultCountryCode + digits.slice(1);

  // E.164 allows 8–15 digits including country code; country codes never start with 0.
  if (!/^[1-9]\d{7,14}$/.test(digits)) return null;
  return digits;
}

/** Shows only the last 4 digits, for logs and responses. */
export function maskPhone(phone) {
  return phone.length <= 4 ? '****' : `${'*'.repeat(phone.length - 4)}${phone.slice(-4)}`;
}
