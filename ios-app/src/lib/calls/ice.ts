import { SUPABASE_ANON_KEY, SUPABASE_URL } from '@/lib/config';
import { supabase } from '@/lib/supabase';
import { cleanIceServers, hasTurn, iceServersFromEnv, type IceServer } from '@/lib/calls/types';

const FRESH_MS = 30 * 60_000;
const RETRY_MS = 60_000;
let cache: { servers: IceServer[]; until: number } | null = null;
let loading: Promise<IceServer[]> | null = null;

function envMap(): Record<string, string | undefined> {
  return {
    EXPO_PUBLIC_TURN_URL: process.env.EXPO_PUBLIC_TURN_URL,
    EXPO_PUBLIC_TURN_USERNAME: process.env.EXPO_PUBLIC_TURN_USERNAME,
    EXPO_PUBLIC_TURN_CREDENTIAL: process.env.EXPO_PUBLIC_TURN_CREDENTIAL,
  };
}

/** STUN is always present. TURN comes from the edge function, then optional public env. */
export function loadIceServers(): Promise<IceServer[]> {
  if (cache && Date.now() < cache.until) return Promise.resolve(cache.servers);
  if (!loading) {
    loading = fetchIceServers().then(({ servers, ttl }) => {
      cache = { servers, until: Date.now() + ttl };
      loading = null;
      return servers;
    });
  }
  return loading;
}

async function fetchIceServers(): Promise<{ servers: IceServer[]; ttl: number }> {
  const fallback = iceServersFromEnv(envMap());
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 5000);
  try {
    const session = (await supabase.auth.getSession()).data.session;
    if (!session) return { servers: fallback, ttl: RETRY_MS };
    const response = await fetch(`${SUPABASE_URL}/functions/v1/turn-credentials`, {
      method: 'POST',
      signal: abort.signal,
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        apikey: SUPABASE_ANON_KEY,
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    if (!response.ok) return { servers: fallback, ttl: RETRY_MS };
    const json = (await response.json()) as { iceServers?: unknown; ttl?: unknown };
    const remote = cleanIceServers(json.iceServers);
    if (!hasTurn(remote)) return { servers: fallback, ttl: RETRY_MS };
    const ttl = typeof json.ttl === 'number' ? Math.min(FRESH_MS, json.ttl * 500) : FRESH_MS;
    return { servers: [...fallback.filter((server) => !server.username), ...remote.filter((server) => server.username)], ttl };
  } catch {
    return { servers: fallback, ttl: RETRY_MS };
  } finally {
    clearTimeout(timer);
  }
}
