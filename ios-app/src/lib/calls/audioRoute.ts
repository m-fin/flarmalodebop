import { Platform } from 'react-native';
import type { CallKind } from '@/lib/calls/types';

type InCall = {
  start: (setup: { media: 'audio' | 'video'; auto?: boolean }) => void;
  stop: () => void;
  setForceSpeakerphoneOn: (on: boolean) => void;
  setKeepScreenOn: (on: boolean) => void;
};

function nativeInCall(): InCall | null {
  if (Platform.OS === 'web') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('react-native-incall-manager').default as InCall;
  } catch {
    return null;
  }
}

export function startCallAudio(kind: CallKind, speaker: boolean): void {
  const incall = nativeInCall();
  if (!incall) return;
  incall.start({ media: kind === 'video' ? 'video' : 'audio', auto: true });
  incall.setKeepScreenOn(true);
  incall.setForceSpeakerphoneOn(speaker || kind === 'video');
}

export function setCallSpeaker(on: boolean): void {
  nativeInCall()?.setForceSpeakerphoneOn(on);
}

export function stopCallAudio(): void {
  const incall = nativeInCall();
  if (!incall) return;
  incall.setKeepScreenOn(false);
  incall.stop();
}
