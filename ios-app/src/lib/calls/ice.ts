import { SUPABASE_ANON_KEY, SUPABASE_URL } from '@/lib/config';
import { supabase } from '@/lib/supabase';
import { defaultIceServers, iceServersFromEnv, type IceServer } from '@/lib/calls/types';

function envMap(): Record<string, string | undefined> {
  return {
    EXPO_PUBLIC_TURN_URL: process.env.EXPO_PUBLIC_TURN_URL,
    EXPO_PUBLIC_TURN_USERNAME: process.env.EXPO_PUBLIC_TURN_USERNAME,
    EXPO_PUBLIC_TURN_CREDENTIAL: process.env.EXPO_PUBLIC_TURN_CREDENTIAL,
  };
}

function asIceServers(value: unknown): IceServer[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const row = item as { urls?: unknown; username?: unknown; credential?: unknown };
    if (typeof row.urls !== 'string' && !Array.isArray(row.urls)) return [];
    return [{
      urls: row.urls as string | string[],
      username: typeof row.username === 'string' ? row.username : undefined,
      credential: typeof row.credential === 'string' ? row.credential : undefined,
    }];
  });
}

/** STUN is always present. TURN comes from the edge function, then optional public env. */
export async function loadIceServers(): Promise<IceServer[]> {
  const fallback = iceServersFromEnv(envMap());
  try {
    const session = (await supabase.auth.getSession()).data.session;
    if (!session) return fallback;
    const response = await fetch(`${SUPABASE_URL}/functions/v1/turn-credentials`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        apikey: SUPABASE_ANON_KEY,
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    if (!response.ok) return fallback;
    const json = (await response.json()) as { iceServers?: unknown };
    const remote = asIceServers(json.iceServers);
    if (!remote.length) return fallback;
    const hasTurn = remote.some((server) => {
      const urls = Array.isArray(server.urls) ? server.urls : [server.urls];
      return urls.some((url) => url.startsWith('turn:') || url.startsWith('turns:'));
    });
    return hasTurn ? remote : [...remote, ...fallback.filter((server) => server.username)];
  } catch {
    return fallback.length ? fallback : defaultIceServers();
  }
}
