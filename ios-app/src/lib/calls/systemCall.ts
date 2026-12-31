import { Platform } from 'react-native';
import { callKitAudio, expectCallKitAudio } from '@/lib/calls/audioRoute';
import type { CallEndReason, CallKind } from '@/lib/calls/types';

type Data = { callUUID?: string; muted?: boolean; output?: string; errorCode?: string; fromPushKit?: string; payload?: unknown };
type Initial = { name: string; data: Data };

type CallKeep = {
  setup: (options: Record<string, unknown>) => Promise<void>;
  displayIncomingCall: (uuid: string, handle: string, name: string, handleType: string, hasVideo: boolean, options?: object) => void;
  startCall: (uuid: string, handle: string, contactIdentifier: string, handleType: string, hasVideo: boolean) => void;
  answerIncomingCall: (uuid: string) => void;
  reportConnectedOutgoingCallWithUUID: (uuid: string) => void;
  reportEndCallWithUUID: (uuid: string, reason: number) => void;
  addEventListener: (event: string, handler: (data: any) => void) => { remove: () => void };
  setMutedCall: (uuid: string, muted: boolean) => void;
  getInitialEvents: () => Promise<Initial[]>;
  clearInitialEvents: () => void;
  setCurrentCallActive: (uuid: string) => void;
  getAudioRoutes: () => Promise<{ name: string; type: string; selected?: boolean }[]>;
  setAudioRoute: (uuid: string, name: string) => Promise<unknown>;
};

let ready = false;
const shown = new Set<string>();

const android = Platform.OS === 'android';
const androidCalls = new Map<string, { name: string; kind: CallKind }>();

/**
 * CallKit on iPhone. On Android a self-managed Telecom call holds the foreground service
 * that keeps the microphone alive in the background; the app draws its own ringing screen.
 */
function callKeep(): CallKeep | null {
  if (Platform.OS !== 'ios' && !android) return null;
  if (android && Number(Platform.Version) < 26) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('react-native-callkeep').default as CallKeep;
  } catch {
    return null;
  }
}

function safe(fn: (keep: CallKeep) => void): boolean {
  const keep = callKeep();
  if (!keep || !ready) return false;
  try {
    fn(keep);
    return true;
  } catch {
    return false;
  }
}

export async function setupSystemCalls(): Promise<boolean> {
  const keep = callKeep();
  if (!keep || ready) return Boolean(keep);
  try {
    await keep.setup({
      ios: {
        appName: 'Flarmo',
        handleType: 'generic',
        supportsVideo: true,
        maximumCallGroups: '1',
        maximumCallsPerCallGroup: '1',
        // Tapping a Recents entry isn't wired up, so keep calls out of the Phone app.
        includesCallsInRecents: false,
        audioSession: { categoryOptions: 0x4 | 0x20, mode: 'AVAudioSessionModeVoiceChat' },
      },
      android: {
        alertTitle: 'Calls',
        alertDescription: 'Flarmo keeps your call running in the background.',
        cancelButton: 'Not now',
        okButton: 'Allow',
        additionalPermissions: [],
        selfManaged: true,
        foregroundService: {
          channelId: 'flarmo-calls',
          channelName: 'Flarmo calls',
          notificationTitle: 'Flarmo call in progress',
          notificationIcon: 'ic_launcher',
        },
      },
    });
    ready = true;
    expectCallKitAudio(true);
    return true;
  } catch {
    return false;
  }
}

/** Returns true when the system is ringing for this call. */
export function showIncomingSystemCall(uuid: string, name: string, kind: CallKind, fromPush = false): boolean {
  if (android) {
    androidCalls.set(uuid, { name, kind });
    return false;
  }
  if (shown.has(uuid)) return true;
  if (fromPush && callKeep()) {
    shown.add(uuid);
    return true;
  }
  const ok = safe((keep) => keep.displayIncomingCall(uuid, name, name, 'generic', kind === 'video', {
    ios: { supportsHolding: false, supportsDTMF: false, supportsGrouping: false, supportsUngrouping: false },
  }));
  if (ok) shown.add(uuid);
  return ok;
}

export function startOutgoingSystemCall(uuid: string, name: string, kind: CallKind): void {
  if (safe((keep) => keep.startCall(uuid, name, name, 'generic', kind === 'video'))) shown.add(uuid);
}

export function answerSystemCall(uuid: string): void {
  const pending = androidCalls.get(uuid);
  if (pending) {
    // Telecom needs the microphone permission, which is granted by now.
    androidCalls.delete(uuid);
    startOutgoingSystemCall(uuid, pending.name, pending.kind);
    return;
  }
  if (shown.has(uuid)) safe((keep) => keep.answerIncomingCall(uuid));
}

/** Telecom owns audio routing during an Android system call. Returns false if it doesn't apply. */
export async function routeSystemSpeaker(on: boolean): Promise<boolean> {
  const keep = callKeep();
  const uuid = [...shown][0];
  if (!android || !keep || !uuid) return false;
  try {
    let route = 'Speaker';
    if (!on) {
      const routes = (await keep.getAudioRoutes()).map((r) => r.type);
      route = routes.includes('Bluetooth') ? 'Bluetooth' : routes.includes('Headset') ? 'Headset' : 'Phone';
    }
    await keep.setAudioRoute(uuid, route);
    return true;
  } catch {
    return false;
  }
}

/** Video calls start on the speaker unless a headset is connected. */
export async function preferSpeakerIfNoHeadset(): Promise<void> {
  const keep = callKeep();
  if (!android || !keep) return;
  try {
    const routes = (await keep.getAudioRoutes()).map((r) => r.type);
    if (!routes.includes('Bluetooth') && !routes.includes('Headset')) await routeSystemSpeaker(true);
  } catch {
    // Keep the default route.
  }
}

export function markSystemCallActive(uuid: string, outgoing = true): void {
  if (!shown.has(uuid)) return;
  if (android) safe((keep) => keep.setCurrentCallActive(uuid));
  else if (outgoing) safe((keep) => keep.reportConnectedOutgoingCallWithUUID(uuid));
}

export function endSystemCall(uuid: string | null, reason: CallEndReason = 'hangup'): void {
  if (!uuid) return;
  shown.delete(uuid);
  androidCalls.delete(uuid);
  const code = reason === 'failed' || reason === 'permission' ? 1 : reason === 'missed' ? 3 : reason === 'replaced' ? 4 : 2;
  // Reporting, unlike endCall, doesn't echo an end event back into the app.
  try {
    callKeep()?.reportEndCallWithUUID(uuid, code);
  } catch {
    // Already gone.
  }
}

export function setSystemMuted(uuid: string | null, muted: boolean): void {
  if (uuid && shown.has(uuid)) safe((keep) => keep.setMutedCall(uuid, muted));
}

export function listenSystemCalls(handlers: {
  onIncoming: (payload: Record<string, unknown>) => void;
  onAnswer: (uuid: string) => void;
  onEnd: (uuid: string) => void;
  onMute?: (uuid: string, muted: boolean) => void;
  onSpeaker?: (on: boolean) => void;
  onReset?: () => void;
}): () => void {
  const keep = callKeep();
  if (!keep) return () => {};
  const incoming = (d: Data) => {
    if (!d?.callUUID) return;
    const id = d.callUUID.toLowerCase();
    if (d.errorCode && d.errorCode !== 'CallUUIDAlreadyExists') {
      shown.delete(id);
      return;
    }
    shown.add(id);
    if (d.fromPushKit === '1' && d.payload && typeof d.payload === 'object') handlers.onIncoming(d.payload as Record<string, unknown>);
  };
  const answer = (d: Data) => {
    if (!d?.callUUID) return;
    shown.add(d.callUUID.toLowerCase());
    handlers.onAnswer(d.callUUID);
  };
  const end = (d: Data) => {
    if (!d?.callUUID) return;
    shown.delete(d.callUUID.toLowerCase());
    handlers.onEnd(d.callUUID);
  };
  const replay = (events: Initial[]) => {
    if (!Array.isArray(events) || !events.length) return;
    keep.clearInitialEvents();
    for (const { name, data } of events) {
      if (name === 'RNCallKeepDidDisplayIncomingCall') incoming(data);
      else if (name === 'RNCallKeepPerformAnswerCallAction') answer(data);
      else if (name === 'RNCallKeepPerformEndCallAction') end(data);
      else if (name === 'RNCallKeepDidActivateAudioSession') callKitAudio(true);
    }
  };
  const subs = [
    keep.addEventListener('didLoadWithEvents', replay),
    keep.addEventListener('didDisplayIncomingCall', incoming),
    keep.addEventListener('answerCall', answer),
    keep.addEventListener('endCall', end),
    keep.addEventListener('didActivateAudioSession', () => callKitAudio(true)),
    keep.addEventListener('didDeactivateAudioSession', () => callKitAudio(false)),
    keep.addEventListener('didPerformSetMutedCallAction', (d: Data) => {
      if (d?.callUUID) handlers.onMute?.(d.callUUID, Boolean(d.muted));
    }),
    keep.addEventListener('didChangeAudioRoute', (d: Data) => {
      if (d?.output) handlers.onSpeaker?.(d.output.toLowerCase() === 'speaker');
    }),
    keep.addEventListener('didResetProvider', () => {
      shown.clear();
      handlers.onReset?.();
    }),
  ];
  Promise.resolve(keep.getInitialEvents()).then(replay).catch(() => {});
  return () => subs.forEach((sub) => sub.remove());
}
