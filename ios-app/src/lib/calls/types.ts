export type CallKind = 'audio' | 'video';

export type CallPhase =
  | 'idle'
  | 'outgoing'
  | 'incoming'
  | 'connecting'
  | 'active'
  | 'reconnecting'
  | 'ended';

export type CallEndReason =
  | 'hangup'
  | 'declined'
  | 'missed'
  | 'busy'
  | 'failed'
  | 'permission'
  | 'replaced';

export type Sdp = { type: string; sdp?: string };
export type Candidate = { candidate?: string; sdpMid?: string | null; sdpMLineIndex?: number | null };

/** `device` tells two phones signed in to the same account apart. `to` targets one device. */
type Envelope = { callId: string; from: string; device?: string; to?: string };

export type CallSignal = Envelope & (
  | { type: 'invite'; uuid: string; kind: CallKind; callerName: string }
  | { type: 'ringing' }
  | { type: 'accept' }
  | { type: 'decline' }
  | { type: 'busy' }
  | { type: 'hangup'; reason: CallEndReason }
  | { type: 'offer'; sdp: Sdp; gen?: number }
  | { type: 'answer'; sdp: Sdp; gen?: number }
  | { type: 'ice'; candidate?: Candidate; candidates?: Candidate[] }
  | { type: 'restart' }
);

export type IceServer = {
  urls: string | string[];
  username?: string;
  credential?: string;
};

export type CallSnapshot = {
  phase: CallPhase;
  callId: string | null;
  uuid: string | null;
  kind: CallKind;
  role: 'caller' | 'callee' | null;
  muted: boolean;
  speaker: boolean;
  cameraOff: boolean;
  remoteName: string;
  endReason: CallEndReason | null;
  iceState: string;
  usingRelay: boolean;
  ringing?: boolean;
  connectedAt?: number | null;
  frontCamera?: boolean;
  weak?: boolean;
};

export const RING_TIMEOUT_MS = 45_000;
export const RECONNECT_GIVE_UP_MS = 30_000;
export const CONNECT_TIMEOUT_MS = 30_000;
export const RETRY_MS = 2_500;
export const SYNC_MS = 5_000;

export function callTopic(meId: string, otherId: string): string {
  const [lo, hi] = meId < otherId ? [meId, otherId] : [otherId, meId];
  return `flarm:call:${lo}:${hi}`;
}

export function newCallId(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function mediaConstraints(kind: CallKind): { audio: Record<string, boolean>; video: false | Record<string, unknown> } {
  return {
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
    video: kind === 'video' ? { facingMode: 'user', width: 640, height: 480, frameRate: 24 } : false,
  };
}

export function defaultIceServers(): IceServer[] {
  return [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] },
  ];
}

export function iceServersFromEnv(env: Record<string, string | undefined> = {}): IceServer[] {
  const servers = defaultIceServers();
  const url = env.EXPO_PUBLIC_TURN_URL?.trim();
  const username = env.EXPO_PUBLIC_TURN_USERNAME?.trim();
  const credential = env.EXPO_PUBLIC_TURN_CREDENTIAL?.trim();
  if (url && username && credential) {
    servers.push({ urls: url.split(',').map((item) => item.trim()).filter(Boolean), username, credential });
  }
  return servers;
}

export function missedCallCopy(kind: CallKind, name: string): string {
  return kind === 'video' ? `Missed video call from ${name}` : `Missed call from ${name}`;
}

/** Drops entries WebRTC would reject. One bad entry makes the whole RTCPeerConnection throw. */
export function cleanIceServers(value: unknown): IceServer[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const row = item as { urls?: unknown; username?: unknown; credential?: unknown };
    const list = (Array.isArray(row.urls) ? row.urls : [row.urls])
      .filter((url): url is string => typeof url === 'string')
      .map((url) => url.trim());
    const username = typeof row.username === 'string' ? row.username : '';
    const credential = typeof row.credential === 'string' ? row.credential : '';
    const out: IceServer[] = [];
    const stun = list.filter((url) => /^stuns?:\S+$/.test(url));
    const turn = list.filter((url) => /^turns?:\S+$/.test(url));
    if (stun.length) out.push({ urls: stun });
    if (turn.length && username && credential) out.push({ urls: turn, username, credential });
    return out;
  });
}

export function hasTurn(servers: IceServer[]): boolean {
  return servers.some((server) => Boolean(server.username));
}

/** Adds Opus in-band FEC and caps the bitrate so voice holds up on weak mobile links. */
export function tuneOpus(sdp: string): string {
  const match = /a=rtpmap:(\d+) opus\/48000/i.exec(sdp);
  if (!match) return sdp;
  const line = new RegExp(`(a=fmtp:${match[1]} )([^\\r\\n]*)`);
  return sdp.replace(line, (_all, head: string, params: string) => {
    const map = new Map(params.split(';').filter(Boolean).map((p) => {
      const [k, v = ''] = p.trim().split('=');
      return [k, v] as [string, string];
    }));
    map.set('useinbandfec', '1');
    map.set('maxaveragebitrate', '40000');
    return head + [...map].map(([k, v]) => `${k}=${v}`).join(';');
  });
}

/** When both people call each other at once, the lower id's call wins on both phones. */
export function winsGlare(meId: string, otherId: string): boolean {
  return meId < otherId;
}

export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}
