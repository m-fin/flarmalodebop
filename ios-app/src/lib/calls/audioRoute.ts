import { Platform } from 'react-native';
import type { CallKind } from '@/lib/calls/types';
import { setChatSoundsHeld } from '@/lib/sounds';

type InCall = {
  start: (setup: { media: 'audio' | 'video'; auto?: boolean }) => void;
  stop: () => void;
  /** true forces speaker, false forces earpiece, null follows the default route (headsets win). */
  setForceSpeakerphoneOn: (on: boolean | null) => void;
  setKeepScreenOn: (on: boolean) => void;
  startRingback: (tone?: string) => void;
  stopRingback: () => void;
  startRingtone: (tone?: string, vibrate?: number[], category?: string, seconds?: number) => void;
  stopRingtone: () => void;
};

let active: CallKind | null = null;
let started = false;
let waitForCallKit = false;
let callKitActive = false;
let fallback: ReturnType<typeof setTimeout> | null = null;
let ringback = false;
let ringtone = false;
let forced: boolean | null = null;

function nativeInCall(): InCall | null {
  if (Platform.OS === 'web') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('react-native-incall-manager').default as InCall;
  } catch {
    return null;
  }
}

function safe(fn: (incall: InCall) => void): void {
  const incall = nativeInCall();
  if (!incall) return;
  try {
    fn(incall);
  } catch {
    // Audio routing is best effort.
  }
}

function webRtcAudio(on: boolean): void {
  if (Platform.OS !== 'ios') return;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { RTCAudioSession } = require('react-native-webrtc');
    if (on) RTCAudioSession.audioSessionDidActivate();
    else RTCAudioSession.audioSessionDidDeactivate();
  } catch {
    // WebRTC manages its own session.
  }
}

function begin(): void {
  if (fallback) clearTimeout(fallback);
  fallback = null;
  if (!active || started) return;
  started = true;
  const media = active;
  safe((incall) => {
    incall.start({ media, auto: true });
    incall.setKeepScreenOn(media === 'video');
    if (forced !== null) incall.setForceSpeakerphoneOn(forced);
    if (ringback && Platform.OS === 'android') incall.startRingback();
  });
}

export function expectCallKitAudio(on: boolean): void {
  waitForCallKit = Platform.OS === 'ios' && on;
}

export function callKitAudio(on: boolean): void {
  callKitActive = on;
  webRtcAudio(on);
  if (on) begin();
}

export function startCallAudio(kind: CallKind): void {
  active = kind;
  forced = null;
  setChatSoundsHeld(true);
  // Starting before CallKit activates the session is a common cause of silent calls.
  if (waitForCallKit && !callKitActive) {
    if (fallback) clearTimeout(fallback);
    fallback = setTimeout(begin, 2500);
    return;
  }
  begin();
}

export function setCallSpeaker(on: boolean): void {
  forced = on;
  if (started) safe((incall) => incall.setForceSpeakerphoneOn(on));
}

export function startRingback(): void {
  ringback = true;
  // iOS has no built-in ringback tone in this library.
  if (started && Platform.OS === 'android') safe((incall) => incall.startRingback());
}

export function startRingtone(): void {
  if (Platform.OS !== 'android') return;
  ringtone = true;
  safe((incall) => incall.startRingtone('_DEFAULT_', [0, 1000, 1000], 'default', 45));
}

export function stopTones(): void {
  if (ringback) safe((incall) => incall.stopRingback());
  if (ringtone) safe((incall) => incall.stopRingtone());
  ringback = false;
  ringtone = false;
}

export function stopCallAudio(): void {
  if (fallback) clearTimeout(fallback);
  fallback = null;
  if (started) {
    safe((incall) => {
      incall.setKeepScreenOn(false);
      incall.stop();
    });
  }
  started = false;
  active = null;
  forced = null;
  setChatSoundsHeld(false);
}
