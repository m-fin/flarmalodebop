import { isPairCode, normalizePairCode } from '@/lib/pairing';
import { secureStorage } from '@/lib/secureStorage';

const PENDING_PAIR_KEY = 'flarm-pending-pair-code';

/** Holds a pair code from a link until the person signs in and taps Pair. */
export async function rememberPendingPairCode(code: string): Promise<void> {
  const normalized = normalizePairCode(code);
  if (!isPairCode(normalized)) return;
  await secureStorage.setItem(PENDING_PAIR_KEY, normalized);
}

export async function loadPendingPairCode(): Promise<string | null> {
  const raw = await secureStorage.getItem(PENDING_PAIR_KEY);
  if (!raw) return null;
  const normalized = normalizePairCode(raw);
  return isPairCode(normalized) ? normalized : null;
}

export async function clearPendingPairCode(): Promise<void> {
  await secureStorage.removeItem(PENDING_PAIR_KEY);
}
