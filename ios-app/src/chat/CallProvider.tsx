import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { useAuth } from '@/auth/AuthProvider';
import { CallEngine } from '@/lib/calls/engine';
import { ensureCallNotifications } from '@/lib/calls/permissions';
import { listenSystemCalls, setupSystemCalls } from '@/lib/calls/systemCall';
import { registerVoipPush } from '@/lib/calls/voip';
import { registerFcmPush } from '@/lib/calls/fcm';
import { missedCallCopy, type CallKind, type CallSnapshot } from '@/lib/calls/types';
import { supabase } from '@/lib/supabase';

type CallContextValue = {
  snapshot: CallSnapshot;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  missed: string | null;
  place: (kind: CallKind) => Promise<void>;
  accept: () => Promise<void>;
  decline: () => Promise<void>;
  hangup: () => void;
  setMuted: (muted: boolean) => void;
  setSpeaker: (speaker: boolean) => void;
  setCameraOff: (off: boolean) => void;
  clearMissed: () => void;
  note: string;
};

const CallContext = createContext<CallContextValue | null>(null);

const idle: CallSnapshot = {
  phase: 'idle',
  callId: null,
  uuid: null,
  kind: 'audio',
  role: null,
  muted: false,
  speaker: false,
  cameraOff: false,
  remoteName: '',
  endReason: null,
  iceState: 'new',
  usingRelay: false,
};

export function CallProvider({ children }: { children: ReactNode }) {
  const { me, other } = useAuth();
  const engineRef = useRef<CallEngine | null>(null);
  const [snapshot, setSnapshot] = useState<CallSnapshot>(idle);
  const [streams, setStreams] = useState<{ local: MediaStream | null; remote: MediaStream | null }>({ local: null, remote: null });
  const [missed, setMissed] = useState<string | null>(null);
  const [note, setNote] = useState('');

  useEffect(() => {
    if (!me || !other) {
      engineRef.current?.stop();
      engineRef.current = null;
      setSnapshot(idle);
      return;
    }
    const engine = new CallEngine({ meId: me.id, meName: me.display, otherId: other.id, otherName: other.display });
    engineRef.current = engine;
    const unsub = engine.subscribe((next) => {
      setSnapshot(next);
      setStreams({ local: engine.localStream, remote: engine.remoteStream });
      if (next.phase === 'ended' && next.endReason === 'missed' && next.role === 'callee') {
        setMissed(missedCallCopy(next.kind, other.display));
      }
    });
    void setupSystemCalls();
    void engine.start();
    const stopSystem = listenSystemCalls({
      onAnswer: () => {
        void engine.accept();
      },
      onEnd: () => {
        engine.hangup('hangup');
      },
      onMute: (_uuid, muted) => engine.setMuted(muted),
    });
    const stopVoip = registerVoipPush(me.id, (payload) => {
      void engine.handleRemotePush(payload);
    });
    let stopFcm = () => {};
    void registerFcmPush(me.id).then((stop) => {
      stopFcm = stop;
    });
    const app = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void loadMissed(me.id, other.display).then((text) => {
          if (text) setMissed(text);
        });
      }
    });
    const tap = Notifications.addNotificationResponseReceivedListener((response) => {
      const data = response.notification.request.content.data as Record<string, unknown>;
      if (data?.flarm === 'call') void engine.handleRemotePush(data);
    });
    return () => {
      unsub();
      stopSystem();
      stopVoip();
      stopFcm();
      app.remove();
      tap.remove();
      engine.stop();
      engineRef.current = null;
    };
  }, [me, other]);

  const place = useCallback(async (kind: CallKind) => {
    const notices = await ensureCallNotifications();
    if (!notices.ok) setNote(notices.message);
    const error = await engineRef.current?.place(kind);
    if (error) setNote(error);
    else setNote('');
  }, []);

  const value = useMemo<CallContextValue>(
    () => ({
      snapshot,
      localStream: streams.local,
      remoteStream: streams.remote,
      missed,
      note,
      place,
      accept: async () => {
        const error = await engineRef.current?.accept();
        if (error) setNote(error);
      },
      decline: async () => {
        await engineRef.current?.decline();
      },
      hangup: () => engineRef.current?.hangup('hangup'),
      setMuted: (muted) => engineRef.current?.setMuted(muted),
      setSpeaker: (speaker) => engineRef.current?.setSpeaker(speaker),
      setCameraOff: (off) => engineRef.current?.setCameraOff(off),
      clearMissed: () => setMissed(null),
    }),
    [snapshot, streams, missed, note, place],
  );

  return <CallContext.Provider value={value}>{children}</CallContext.Provider>;
}

export function useCall(): CallContextValue {
  const value = useContext(CallContext);
  if (!value) {
    return {
      snapshot: idle,
      localStream: null,
      remoteStream: null,
      missed: null,
      note: '',
      place: async () => {},
      accept: async () => {},
      decline: async () => {},
      hangup: () => {},
      setMuted: () => {},
      setSpeaker: () => {},
      setCameraOff: () => {},
      clearMissed: () => {},
    };
  }
  return value;
}

async function loadMissed(userId: string, otherName: string): Promise<string | null> {
  const { data } = await supabase
    .from('calls')
    .select('kind, status, callee, created_at')
    .eq('callee', userId)
    .eq('status', 'missed')
    .order('created_at', { ascending: false })
    .limit(1);
  const row = data?.[0] as { kind?: string } | undefined;
  if (!row) return null;
  return missedCallCopy(row.kind === 'video' ? 'video' : 'audio', otherName);
}

export function callUiVisible(phase: CallSnapshot['phase']): boolean {
  return phase !== 'idle';
}

export function isNativeCallPlatform(): boolean {
  return Platform.OS === 'ios' || Platform.OS === 'android';
}
