/** Pure helpers for Flarmo's 1-on-1 pairing and Sign in with Apple display names. */

export function pairRoom(a: string, b: string, kind: 'chat' | 'calendar' = 'chat'): string {
  const [x, y] = [a, b].slice().sort();
  return `${kind === 'chat' ? 'flarm:pair' : 'flarm:cal'}:${x}:${y}`;
}

export function normalizePairCode(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .replace(/[01I]/g, (ch) => (ch === '0' || ch === '1' ? (ch === '0' ? 'O' : 'L') : 'L'));
}

export function isPairCode(raw: string): boolean {
  return normalizePairCode(raw).length === 6;
}

export type AppleName = {
  givenName?: string | null;
  familyName?: string | null;
} | null;

export function displayNameFromApple(fullName?: AppleName, email?: string | null, fallback = 'Friend'): string {
  const parts = [fullName?.givenName, fullName?.familyName].map((p) => p?.trim()).filter(Boolean) as string[];
  if (parts.length) return parts.join(' ').slice(0, 80);
  const local = email?.split('@')[0]?.trim();
  if (local && !/privaterelay\.appleid\.com$/i.test(email ?? '')) return local.slice(0, 80);
  return fallback;
}

export function formatPairCode(code: string): string {
  const normalized = normalizePairCode(code);
  if (normalized.length !== 6) return normalized;
  return `${normalized.slice(0, 3)} ${normalized.slice(3)}`;
}

const PAIR_SCHEMES = new Set(['flarmo', 'flarmalodebop', 'app.flarmalodebop.ios', 'app.flarmalodebop']);

/** Reads `flarmo://pair?code=ABC234` and `flarmo://pair/ABC234`. Older invite links still open. */
export function pairCodeFromUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    const scheme = url.protocol.replace(/:$/, '').toLowerCase();
    if (!PAIR_SCHEMES.has(scheme)) return null;
    const host = url.hostname.toLowerCase();
    const parts = url.pathname
      .split('/')
      .map((part) => part.trim())
      .filter(Boolean);
    const pairRoute = host === 'pair' || parts[0]?.toLowerCase() === 'pair';
    if (!pairRoute) return null;
    const fromQuery = url.searchParams.get('code') ?? '';
    const fromPath = host === 'pair' ? (parts[0] ?? '') : (parts[1] ?? '');
    const normalized = normalizePairCode(fromQuery || fromPath);
    return isPairCode(normalized) ? normalized : null;
  } catch {
    return null;
  }
}

export function pairInviteUrl(code: string): string {
  return `flarmo://pair?code=${normalizePairCode(code)}`;
}

export function pairShareMessage(code: string): string {
  const normalized = normalizePairCode(code);
  return `Pair with me on Flarmo.\nCode: ${formatPairCode(normalized)}\n${pairInviteUrl(normalized)}`;
}
