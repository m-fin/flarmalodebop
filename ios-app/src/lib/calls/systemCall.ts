import { Platform } from 'react-native';
import type { CallKind } from '@/lib/calls/types';

type CallKeep = {
  setup: (options: Record<string, unknown>) => Promise<void>;
  displayIncomingCall: (uuid: string, handle: string, localizedCallerName: string, handleType: string, hasVideo: boolean) => void;
  startCall: (uuid: string, handle: string, contactIdentifier: string, handleType: string, hasVideo: boolean) => void;
  answerIncomingCall: (uuid: string) => void;
  endCall: (uuid: string) => void;
  setCurrentCallActive: (uuid: string) => void;
  reportEndCallWithUUID: (uuid: string, reason: number) => void;
  addEventListener: (event: string, handler: (data: { callUUID?: string }) => void) => void;
  removeEventListener: (event: string) => void;
  setMutedCall: (uuid: string, muted: boolean) => void;
  backToForeground: () => void;
};

let ready = false;

function callKeep(): CallKeep | null {
  if (Platform.OS === 'web') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('react-native-callkeep').default as CallKeep;
  } catch {
    return null;
  }
}

export async function setupSystemCalls(): Promise<boolean> {
  const keep = callKeep();
  if (!keep || ready) return Boolean(keep);
  try {
    await keep.setup({
      ios: {
        appName: 'Flarmo',
        supportsVideo: true,
        maximumCallGroups: '1',
        maximumCallsPerCallGroup: '1',
      },
      android: {
        alertTitle: 'Calls need phone access',
        alertDescription: 'Flarmo uses the phone account so incoming calls can ring on the lock screen, including Bluetooth and car audio.',
        cancelButton: 'Not now',
        okButton: 'Allow',
        additionalPermissions: [],
        foregroundService: {
          channelId: 'flarmo-calls',
          channelName: 'Flarmo calls',
          notificationTitle: 'Flarmo call in progress',
        },
      },
    });
    ready = true;
    return true;
  } catch {
    return false;
  }
}

export function showIncomingSystemCall(uuid: string, name: string, kind: CallKind): void {
  callKeep()?.displayIncomingCall(uuid, name, name, 'generic', kind === 'video');
}

export function startOutgoingSystemCall(uuid: string, name: string, kind: CallKind): void {
  callKeep()?.startCall(uuid, name, name, 'generic', kind === 'video');
}

export function markSystemCallActive(uuid: string): void {
  callKeep()?.setCurrentCallActive(uuid);
}

export function endSystemCall(uuid: string | null): void {
  if (!uuid) return;
  try {
    callKeep()?.endCall(uuid);
  } catch {
    callKeep()?.reportEndCallWithUUID(uuid, 2);
  }
}

export function setSystemMuted(uuid: string | null, muted: boolean): void {
  if (!uuid) return;
  callKeep()?.setMutedCall(uuid, muted);
}

export function listenSystemCalls(handlers: {
  onAnswer: (uuid: string) => void;
  onEnd: (uuid: string) => void;
  onMute?: (uuid: string, muted: boolean) => void;
}): () => void {
  const keep = callKeep();
  if (!keep) return () => {};
  keep.addEventListener('answerCall', ({ callUUID }) => {
    if (callUUID) handlers.onAnswer(callUUID);
  });
  keep.addEventListener('endCall', ({ callUUID }) => {
    if (callUUID) handlers.onEnd(callUUID);
  });
  keep.addEventListener('didPerformSetMutedCallAction', (data) => {
    const muted = Boolean((data as { muted?: boolean }).muted);
    if (data.callUUID) handlers.onMute?.(data.callUUID, muted);
  });
  return () => {
    keep.removeEventListener('answerCall');
    keep.removeEventListener('endCall');
    keep.removeEventListener('didPerformSetMutedCallAction');
  };
}
