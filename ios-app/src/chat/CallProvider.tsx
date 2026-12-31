import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { useAuth } from '@/auth/AuthProvider';
import { CallEngine, callsSupported } from '@/lib/calls/engine';
import { listenSystemCalls, setupSystemCalls } from '@/lib/calls/systemCall';
import { registerVoipPush } from '@/lib/calls/voip';
import { missedCallCopy, type CallKind, type CallSnapshot } from '@/lib/calls/types';
import { upgradeSecureItem } from '@/lib/secureStorage';
import { supabase } from '@/lib/supabase';

type CallContextValue = {
  available: boolean;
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
  flipCamera: () => void;
  clearMissed: () => void;
  clearNote: () => void;
  note: string;
};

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

const noop = () => {};
const fallback: CallContextValue = {
  available: false,
  snapshot: idle,
  localStream: null,
  remoteStream: null,
  missed: null,
  note: '',
  place: async () => {},
  accept: async () => {},
  decline: async () => {},
  hangup: noop,
  setMuted: noop,
  setSpeaker: noop,
  setCameraOff: noop,
  flipCamera: noop,
  clearMissed: noop,
  clearNote: noop,
};

const CallContext = createContext<CallContextValue>(fallback);
const seenKey = (userId: string) => `flarm-missed-seen-${userId}`;

export function CallProvider({ children }: { children: ReactNode }) {
  const { me, other } = useAuth();
  const engineRef = useRef<CallEngine | null>(null);
  const [snapshot, setSnapshot] = useState<CallSnapshot>(idle);
  const [streams, setStreams] = useState<{ local: MediaStream | null; remote: MediaStream | null }>({ local: null, remote: null });
  const [missed, setMissed] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [available, setAvailable] = useState(false);

  // Auth hands out new profile objects every few seconds. Only ids may restart the engine.
  const meId = me?.id;
  const otherId = other?.id;
  const names = useRef({ me: '', other: '' });
  const meName = me?.display ?? '';
  const otherName = other?.display ?? '';

  useEffect(() => {
    names.current = { me: meName, other: otherName };
    engineRef.current?.rename(meName, otherName);
  }, [meName, otherName]);

  useEffect(() => {
    if (!meId || !otherId || !callsSupported()) return;
    let live = true;
    const engine = new CallEngine({ meId, meName: names.current.me, otherId, otherName: names.current.other });
    engineRef.current = engine;
    setAvailable(true);
    const unsub = engine.subscribe((next) => {
      setSnapshot(next);
      setStreams((prev) => (prev.local === engine.localStream && prev.remote === engine.remoteStream
        ? prev
        : { local: engine.localStream, remote: engine.remoteStream }));
      if (next.phase === 'ended' && next.endReason === 'missed' && next.role === 'callee') {
        setMissed(missedCallCopy(next.kind, names.current.other));
      }
      if (next.phase === 'active') {
        setMissed(null);
        setNote('');
      }
    });
    void upgradeSecureItem('flarm-auth').catch(() => {});
    const checkMissed = () => {
      loadMissed(meId, otherId).then((kind) => {
        if (live && kind) setMissed(missedCallCopy(kind, names.current.other));
      }).catch(() => {});
    };
    checkMissed();
    const app = AppState.addEventListener('change', (state) => {
      if (state === 'active') checkMissed();
    });

    let stopSystem = noop;
    let stopVoip = noop;
    let tap: { remove: () => void } | null = null;
    const onPush = (payload: Record<string, unknown>) => void engine.handleRemotePush(payload, true);
    void setupSystemCalls().then(() => {
      if (!live) return;
      stopSystem = listenSystemCalls({
        onIncoming: onPush,
        onAnswer: (uuid) => engine.systemAnswer(uuid),
        onEnd: (uuid) => engine.systemEnd(uuid),
        onMute: (_uuid, muted) => engine.setMuted(muted, true),
        onSpeaker: (on) => engine.setSpeaker(on, true),
        onReset: () => engine.hangup('failed'),
      });
      stopVoip = registerVoipPush(onPush);
      void engine.start();
    });
    if (Platform.OS !== 'web') {
      const open = (response: Notifications.NotificationResponse | null) => {
        const data = response?.notification.request.content.data as Record<string, unknown> | undefined;
        if (data?.flarm === 'call') void engine.handleRemotePush(data, false);
      };
      tap = Notifications.addNotificationResponseReceivedListener(open);
      Notifications.getLastNotificationResponseAsync().then((r) => live && open(r)).catch(() => {});
    }
    return () => {
      live = false;
      unsub();
      stopSystem();
      stopVoip();
      app.remove();
      tap?.remove();
      engine.stop();
      engineRef.current = null;
      setAvailable(false);
      setSnapshot(idle);
      setStreams({ local: null, remote: null });
      setMissed(null);
    };
  }, [meId, otherId]);

  const actions = useMemo(() => {
    const run = async (work: (engine: CallEngine) => Promise<string | null>) => {
      const engine = engineRef.current;
      if (!engine) return;
      setNote('');
      try {
        const error = await work(engine);
        if (error) setNote(error);
      } catch {
        setNote('Something went wrong with the call. Try again.');
      }
    };
    return {
      place: (kind: CallKind) => run((e) => e.place(kind)),
      accept: () => run((e) => e.accept()),
      decline: async () => { await engineRef.current?.decline(); },
      hangup: () => engineRef.current?.hangup('hangup'),
      setMuted: (muted: boolean) => engineRef.current?.setMuted(muted),
      setSpeaker: (speaker: boolean) => engineRef.current?.setSpeaker(speaker),
      setCameraOff: (off: boolean) => engineRef.current?.setCameraOff(off),
      flipCamera: () => void engineRef.current?.flipCamera(),
      clearNote: () => setNote(''),
    };
  }, []);

  const value = useMemo<CallContextValue>(
    () => ({
      ...actions,
      available,
      snapshot,
      localStream: streams.local,
      remoteStream: streams.remote,
      missed,
      note,
      clearMissed: () => {
        setMissed(null);
        if (meId) AsyncStorage.setItem(seenKey(meId), new Date().toISOString()).catch(() => {});
      },
    }),
    [actions, available, snapshot, streams, missed, note, meId],
  );

  return <CallContext.Provider value={value}>{children}</CallContext.Provider>;
}

export function useCall(): CallContextValue {
  return useContext(CallContext);
}

async function loadMissed(userId: string, otherId: string): Promise<CallKind | null> {
  const seen = await AsyncStorage.getItem(seenKey(userId));
  const dayAgo = new Date(Date.now() - 24 * 3600_000).toISOString();
  const { data } = await supabase
    .from('calls')
    .select('kind, status, created_at')
    .eq('callee', userId)
    .eq('caller', otherId)
    .order('created_at', { ascending: false })
    .limit(1);
  const row = data?.[0] as { kind?: string; status?: string; created_at: string } | undefined;
  if (!row || row.status !== 'missed') return null;
  if (Date.parse(row.created_at) <= Date.parse(seen && seen > dayAgo ? seen : dayAgo)) return null;
  return row.kind === 'video' ? 'video' : 'audio';
}
