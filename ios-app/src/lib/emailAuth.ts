/** Email one-time-code helpers for Android (and other non-Apple) sign-in. */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isEmailAddress(raw: string): boolean {
  const email = normalizeEmail(raw);
  return email.length >= 5 && email.length <= 254 && EMAIL_RE.test(email);
}

export function normalizeEmailOtp(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, 8);
}

export function isEmailOtp(raw: string): boolean {
  const token = normalizeEmailOtp(raw);
  return token.length >= 6 && token.length <= 8;
}

export function displayNameFromEmail(email: string, fallback = 'Friend'): string {
  const local = normalizeEmail(email).split('@')[0]?.trim();
  if (!local) return fallback;
  return local.slice(0, 80);
}
