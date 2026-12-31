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

export type CallSignal =
  | { type: 'invite'; callId: string; uuid: string; from: string; kind: CallKind; callerName: string }
  | { type: 'ringing'; callId: string; from: string }
  | { type: 'accept'; callId: string; from: string }
  | { type: 'decline'; callId: string; from: string }
  | { type: 'busy'; callId: string; from: string }
  | { type: 'hangup'; callId: string; from: string; reason: CallEndReason }
  | { type: 'offer'; callId: string; from: string; sdp: { type: string; sdp?: string } }
  | { type: 'answer'; callId: string; from: string; sdp: { type: string; sdp?: string } }
  | { type: 'ice'; callId: string; from: string; candidate: { candidate?: string; sdpMid?: string | null; sdpMLineIndex?: number | null } }
  | { type: 'restart'; callId: string; from: string };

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
};

export const RING_TIMEOUT_MS = 45_000;
export const RECONNECT_GIVE_UP_MS = 20_000;

export function callTopic(meId: string, otherId: string): string {
  const [lo, hi] = meId < otherId ? [meId, otherId] : [otherId, meId];
  return `flarm:call:${lo}:${hi}`;
}

export function legacyCallTopic(): string {
  return 'flarm:calls';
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
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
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
