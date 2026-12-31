import { AppState, Platform } from 'react-native';
import * as Network from 'expo-network';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '@/lib/config';
import { supabase } from '@/lib/supabase';
import { loadIceServers } from '@/lib/calls/ice';
import { ensureCallPermissions } from '@/lib/calls/permissions';
import { setCallSpeaker, startCallAudio, startRingback, startRingtone, stopCallAudio, stopTones } from '@/lib/calls/audioRoute';
import {
  answerSystemCall,
  endSystemCall,
  markSystemCallActive,
  preferSpeakerIfNoHeadset,
  routeSystemSpeaker,
  setSystemMuted,
  showIncomingSystemCall,
  startOutgoingSystemCall,
} from '@/lib/calls/systemCall';
import {
  CONNECT_TIMEOUT_MS,
  RECONNECT_GIVE_UP_MS,
  RETRY_MS,
  RING_TIMEOUT_MS,
  SYNC_MS,
  callTopic,
  defaultIceServers,
  mediaConstraints,
  newCallId,
  tuneOpus,
  winsGlare,
  type CallEndReason,
  type CallKind,
  type CallPhase,
  type CallSignal,
  type CallSnapshot,
  type Candidate,
  type IceServer,
  type Sdp,
} from '@/lib/calls/types';

type Listener = (snapshot: CallSnapshot) => void;
type Timer = ReturnType<typeof setTimeout>;
type Status = 'ringing' | 'active' | 'ended' | 'missed' | 'declined';
type Row = { id: string; caller: string; callee: string; kind: CallKind; status: Status; created_at: string };
type Body = CallSignal extends infer S ? (S extends CallSignal ? Omit<S, 'callId' | 'from' | 'device'> : never) : never;

type EngineOpts = {
  meId: string;
  meName: string;
  otherId: string;
  otherName: string;
};

/** Everything that belongs to one call. Async work checks that its session is still current. */
type Session = {
  id: string;
  kind: CallKind;
  role: 'caller' | 'callee';
  phase: CallPhase;
  peer: string | undefined;
  pc: RTCPeerConnection | null;
  local: MediaStream | null;
  remote: MediaStream | null;
  ice: Promise<IceServer[]>;
  pendingIce: Candidate[];
  outIce: Candidate[];
  outIceTimer: Timer | null;
  gen: number;
  offer: Sdp | null;
  answer: Sdp | null;
  lastRestart: number;
  timers: Map<string, Timer>;
  queue: Promise<void>;
  row: Promise<boolean>;
  answeredBySystem: boolean;
  recorded: boolean;
  lost: number;
  received: number;
};

const FINAL: Status[] = ['ended', 'missed', 'declined'];
const COLUMNS = 'id, caller, callee, kind, status, created_at';

function emptySnapshot(remoteName = ''): CallSnapshot {
  return {
    phase: 'idle',
    callId: null,
    uuid: null,
    kind: 'audio',
    role: null,
    muted: false,
    speaker: false,
    cameraOff: false,
    remoteName,
    endReason: null,
    iceState: 'new',
    usingRelay: false,
    ringing: false,
    connectedAt: null,
    frontCamera: true,
    weak: false,
  };
}

function withTimeout<T>(work: PromiseLike<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    Promise.resolve(work).then(
      (value) => { clearTimeout(timer); resolve(value); },
      () => { clearTimeout(timer); resolve(fallback); },
    );
  });
}

function releaseStream(stream: MediaStream | null): void {
  if (!stream) return;
  try {
    stream.getTracks().forEach((track) => track.stop());
    (stream as MediaStream & { release?: () => void }).release?.();
  } catch {
    // Already released.
  }
}

export class CallEngine {
  private opts: EngineOpts;
  private device = newCallId();
  private snapshot: CallSnapshot;
  private listeners = new Set<Listener>();
  private channel: RealtimeChannel | null = null;
  private joined = false;
  private joining: Promise<void> | null = null;
  private retryTimer: Timer | null = null;
  private retryDelay = 2000;
  private resetTimer: Timer | null = null;
  private stopped = false;
  private placing = false;
  private session: Session | null = null;
  private finished = new Set<string>();
  private earlyAnswers = new Set<string>();
  private checking = new Set<string>();
  private unsent: { id: string; status: Status }[] = [];
  private networkSub: { remove: () => void } | null = null;
  private appSub: { remove: () => void } | null = null;
  private lastNetwork = '';

  constructor(opts: EngineOpts) {
    this.opts = opts;
    this.snapshot = emptySnapshot(opts.otherName);
  }

  get localStream(): MediaStream | null {
    return this.session?.local ?? null;
  }

  get remoteStream(): MediaStream | null {
    return this.session?.remote ?? null;
  }

  rename(meName: string, otherName: string): void {
    this.opts = { ...this.opts, meName, otherName };
    this.patch({ remoteName: otherName });
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => this.listeners.delete(listener);
  }

  async start(): Promise<void> {
    void loadIceServers();
    try {
      this.networkSub = Network.addNetworkStateListener((state) => {
        const key = `${state.type ?? ''}:${state.isConnected ? '1' : '0'}`;
        const changed = this.lastNetwork !== '' && this.lastNetwork !== key;
        this.lastNetwork = key;
        if (!changed || !state.isConnected) return;
        if (!this.joined) void this.join();
        const s = this.session;
        if (s?.pc && (s.phase === 'active' || s.phase === 'reconnecting')) this.requestRestart(s);
        void this.sync();
      });
    } catch {
      // ICE state changes still trigger recovery.
    }
    this.appSub = AppState.addEventListener('change', (next) => {
      if (next !== 'active') return;
      if (!this.joined) void this.join();
      void this.sync();
    });
    await this.join();
  }

  stop(): void {
    if (this.session) this.hangup('hangup');
    this.stopped = true;
    this.networkSub?.remove();
    this.appSub?.remove();
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.resetTimer) clearTimeout(this.resetTimer);
    const channel = this.channel;
    this.channel = null;
    this.joined = false;
    // Give the hangup signal a moment to leave before the channel closes.
    if (channel) setTimeout(() => void supabase.removeChannel(channel), 300);
  }

  // ---- user actions ----

  async place(kind: CallKind): Promise<string | null> {
    if (this.stopped) return 'Calls are not ready yet.';
    if (this.session?.phase === 'incoming') return this.accept();
    if (this.session || this.placing) return 'A call is already in progress.';
    this.placing = true;
    try {
      const permission = await ensureCallPermissions(kind);
      if (!permission.ok) return permission.message;
    } finally {
      this.placing = false;
    }
    if (this.stopped) return null;
    // The other person may have called while the permission prompt was open.
    if (this.session) return (this.session as Session).phase === 'incoming' ? this.accept() : 'A call is already in progress.';

    const s = this.begin(newCallId(), kind, 'caller', 'outgoing');
    startOutgoingSystemCall(s.id, this.opts.otherName, kind);
    startCallAudio(kind);
    this.arm(s, 'ring', RING_TIMEOUT_MS, () => this.end(s, 'missed', true));
    this.armSync(s);

    if (!(await this.openMedia(s))) return this.mediaError(s);
    s.row = this.insertRow(s);
    if (!(await s.row)) {
      if (this.current(s)) this.end(s, 'failed', false);
      return 'Couldn’t start the call. Check your connection and try again.';
    }
    if (!this.current(s) || s.phase !== 'outgoing') return null;
    startRingback();
    this.invite(s);
    void this.wakeCallee(s.id);
    // Repeat the invite until the other phone confirms it is ringing.
    const repeat = () => {
      if (s.phase !== 'outgoing' || this.snapshot.ringing) return;
      this.invite(s);
      this.arm(s, 'invite', RETRY_MS * 2, repeat);
    };
    this.arm(s, 'invite', RETRY_MS * 2, repeat);
    return null;
  }

  async accept(fromSystem = false): Promise<string | null> {
    const s = this.session;
    if (!s || s.phase !== 'incoming') return null;
    s.answeredBySystem = fromSystem;
    stopTones();
    this.disarm(s, 'ring');
    this.setPhase(s, 'connecting');
    this.arm(s, 'connect', CONNECT_TIMEOUT_MS, () => this.end(s, 'failed', true));
    if (!fromSystem && Platform.OS !== 'android') answerSystemCall(s.id);
    startCallAudio(s.kind);

    const permission = await ensureCallPermissions(s.kind);
    if (!this.current(s)) return null;
    if (!permission.ok) {
      this.end(s, 'permission', true);
      return permission.message;
    }
    if (Platform.OS === 'android') answerSystemCall(s.id);
    if (!(await this.openMedia(s))) return this.mediaError(s);
    await this.openPeer(s);
    if (!this.current(s)) return null;

    const claimed = await this.claim(s);
    if (!this.current(s)) return null;
    if (claimed === 'taken') {
      this.end(s, 'replaced', false);
      return null;
    }
    if (claimed === 'over') {
      this.end(s, 'missed', false);
      return null;
    }
    s.recorded = claimed === 'ok';
    this.sendAccept(s);
    return null;
  }

  async decline(): Promise<void> {
    const s = this.session;
    if (s?.phase === 'incoming') this.end(s, 'declined', true);
  }

  hangup(reason: CallEndReason = 'hangup'): void {
    const s = this.session;
    if (!s) return;
    this.end(s, s.phase === 'incoming' && reason === 'hangup' ? 'declined' : reason, true);
  }

  setMuted(muted: boolean, fromSystem = false): void {
    const s = this.session;
    if (!s || this.snapshot.muted === muted) return;
    s.local?.getAudioTracks().forEach((track) => {
      track.enabled = !muted;
    });
    if (!fromSystem) setSystemMuted(s.id, muted);
    this.patch({ muted });
  }

  setSpeaker(speaker: boolean, fromSystem = false): void {
    const s = this.session;
    if (!s) return;
    if (!fromSystem) {
      void Promise.resolve(routeSystemSpeaker(speaker)).then((done) => {
        if (!done && this.current(s)) setCallSpeaker(speaker);
      });
    }
    if (this.snapshot.speaker !== speaker) this.patch({ speaker });
  }

  setCameraOff(cameraOff: boolean): void {
    const s = this.session;
    if (!s) return;
    s.local?.getVideoTracks().forEach((track) => {
      track.enabled = !cameraOff;
    });
    this.patch({ cameraOff });
  }

  async flipCamera(): Promise<void> {
    const s = this.session;
    const track = s?.local?.getVideoTracks()[0];
    if (!s || !track || Platform.OS === 'web') return;
    const front = !this.snapshot.frontCamera;
    try {
      await track.applyConstraints({ facingMode: front ? 'user' : 'environment' });
      if (this.current(s)) this.patch({ frontCamera: front });
    } catch {
      // Keep the current camera.
    }
  }

  // ---- system call UI ----

  systemAnswer(uuid: string): void {
    const id = uuid.toLowerCase();
    if (this.finished.has(id)) return;
    const s = this.session;
    if (s?.id === id) {
      if (s.phase === 'incoming') void this.accept(true);
      return;
    }
    // Answered from the lock screen before the app knew about the call.
    this.earlyAnswers.add(id);
    void this.adopt(id, true);
  }

  systemEnd(uuid: string): void {
    const id = uuid.toLowerCase();
    const s = this.session;
    if (s?.id === id) {
      this.hangup('hangup');
      return;
    }
    if (this.finished.has(id)) return;
    // Declined from the lock screen before the app knew about the call.
    this.finished.add(id);
    this.earlyAnswers.delete(id);
    this.sendRaw({ type: 'decline', callId: id, from: this.opts.meId, device: this.device });
    void this.writeStatus(id, 'declined');
  }

  async handleRemotePush(payload: Record<string, unknown>, fromSystem = true): Promise<void> {
    const raw = typeof payload.callId === 'string' ? payload.callId : typeof payload.uuid === 'string' ? payload.uuid : null;
    if (raw) await this.adopt(raw.toLowerCase(), fromSystem);
  }

  // ---- setup ----

  private current(s: Session): boolean {
    return this.session === s;
  }

  private begin(id: string, kind: CallKind, role: 'caller' | 'callee', phase: CallPhase): Session {
    if (this.resetTimer) clearTimeout(this.resetTimer);
    this.resetTimer = null;
    const s: Session = {
      id, kind, role, phase,
      peer: undefined,
      pc: null, local: null, remote: null,
      ice: withTimeout(loadIceServers(), 4000, defaultIceServers()),
      pendingIce: [], outIce: [], outIceTimer: null,
      gen: 0, offer: null, answer: null, lastRestart: 0,
      timers: new Map(),
      queue: Promise.resolve(),
      row: Promise.resolve(true),
      answeredBySystem: false,
      recorded: false,
      lost: 0, received: 0,
    };
    this.session = s;
    this.snapshot = {
      ...emptySnapshot(this.opts.otherName),
      phase, callId: id, uuid: id, kind, role,
      speaker: kind === 'video',
    };
    this.emit();
    return s;
  }

  private ring(id: string, kind: CallKind, fromPush: boolean, ageMs = 0): void {
    const s = this.begin(id, kind, 'callee', 'incoming');
    const shown = showIncomingSystemCall(id, this.opts.otherName, kind, fromPush);
    if (this.earlyAnswers.delete(id)) {
      void this.accept(true);
      return;
    }
    if (!shown) startRingtone();
    this.send(s, { type: 'ringing' });
    this.arm(s, 'ring', Math.max(8000, RING_TIMEOUT_MS - ageMs) + 2000, () => this.end(s, 'missed', false));
    this.armSync(s);
  }

  /** Picks up a call known only by id, after checking that it is still ringing. */
  private async adopt(id: string, fromPush: boolean): Promise<void> {
    if (this.session?.id === id) return;
    if (this.finished.has(id)) {
      if (fromPush) endSystemCall(id, 'missed');
      return;
    }
    if (this.checking.has(id)) return;
    this.checking.add(id);
    const row = await this.readRow(id);
    this.checking.delete(id);
    if (this.stopped || this.session?.id === id) return;
    if (this.finished.has(id)) return;
    if (row === undefined) {
      // The lookup failed. Keep trying briefly so a slow wake-up doesn't drop a real call.
      setTimeout(() => {
        if (!this.stopped && !this.session) void this.sync();
      }, RETRY_MS);
      return;
    }
    if (!row || row.callee !== this.opts.meId || row.caller !== this.opts.otherId || row.status !== 'ringing' || this.session) {
      this.earlyAnswers.delete(id);
      if (!this.session || this.session.id !== id) endSystemCall(id, row?.status === 'active' ? 'replaced' : 'missed');
      return;
    }
    this.ring(id, row.kind, fromPush, Math.max(0, Date.now() - Date.parse(row.created_at)) || 0);
  }

  private join(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.joining) return this.joining;
    this.joining = (async () => {
      try {
        if (this.retryTimer) clearTimeout(this.retryTimer);
        this.retryTimer = null;
        const old = this.channel;
        this.channel = null;
        this.joined = false;
        if (old) await supabase.removeChannel(old);
        const { data } = await supabase.auth.getSession();
        if (data.session?.access_token) await supabase.realtime.setAuth(data.session.access_token);
        if (this.stopped) return;
        const channel = supabase.channel(callTopic(this.opts.meId, this.opts.otherId), {
          config: { private: true, broadcast: { self: false } },
        });
        this.channel = channel;
        channel
          .on('broadcast', { event: 'signal' }, ({ payload }) => {
            if (this.channel === channel) this.receive(payload as CallSignal);
          })
          .on('postgres_changes', { event: '*', schema: 'public', table: 'calls' }, ({ new: row }) => {
            if (this.channel === channel && row) this.onRow(row as Row);
          })
          .subscribe((status) => {
            if (this.channel !== channel || this.stopped) return;
            this.joined = status === 'SUBSCRIBED';
            if (this.joined) {
              this.retryDelay = 2000;
              void this.sync();
            } else if (!this.retryTimer) {
              this.retryTimer = setTimeout(() => {
                this.retryTimer = null;
                if (!this.joined) void this.join();
              }, this.retryDelay);
              this.retryDelay = Math.min(this.retryDelay * 2, 30000);
            }
          });
      } catch {
        if (!this.stopped && !this.retryTimer) this.retryTimer = setTimeout(() => void this.join(), this.retryDelay);
      } finally {
        this.joining = null;
      }
    })();
    return this.joining;
  }

  // ---- signaling ----

  private sendRaw(signal: CallSignal): void {
    const channel = this.channel;
    if (!channel) {
      if (!this.stopped) void this.join();
      return;
    }
    Promise.resolve(channel.send({ type: 'broadcast', event: 'signal', payload: signal })).catch(() => {});
  }

  private send(s: Session, body: Body, direct = false): void {
    this.sendRaw({ ...body, callId: s.id, from: this.opts.meId, device: this.device, to: direct ? s.peer : undefined } as CallSignal);
  }

  private invite(s: Session): void {
    this.send(s, { type: 'invite', uuid: s.id, kind: s.kind, callerName: this.opts.meName });
  }

  private sendAccept(s: Session): void {
    if (!this.current(s) || s.gen > 0) return;
    this.send(s, { type: 'accept' });
    this.arm(s, 'retry', RETRY_MS, () => this.sendAccept(s));
  }

  private receive(signal: CallSignal): void {
    if (!signal?.type || typeof signal.callId !== 'string' || this.stopped) return;
    if (signal.device === this.device) return;
    const s = this.session;

    if (signal.from === this.opts.meId) {
      // Another device on this same account handled the call.
      if (s?.id === signal.callId && s.role === 'callee' && s.phase === 'incoming' && (signal.type === 'accept' || signal.type === 'decline')) {
        this.end(s, 'replaced', false);
      }
      return;
    }
    if (signal.from !== this.opts.otherId) return;
    if (signal.to && signal.to !== this.device) return;

    if (signal.type === 'invite') {
      this.onInvite(signal);
      return;
    }
    if (!s || signal.callId !== s.id) {
      if (signal.type === 'hangup' || signal.type === 'decline') {
        this.finished.add(signal.callId);
        if (this.checking.has(signal.callId) || this.earlyAnswers.delete(signal.callId)) endSystemCall(signal.callId, 'missed');
      }
      return;
    }

    switch (signal.type) {
      case 'ringing':
        if (s.phase === 'outgoing' && !this.snapshot.ringing) this.patch({ ringing: true });
        return;
      case 'accept':
        if (s.role !== 'caller') return;
        if (s.phase === 'outgoing') {
          s.peer = signal.device;
          this.enqueue(s, () => this.callerAccepted(s));
        } else if (s.offer && s.peer === signal.device) {
          this.send(s, { type: 'offer', sdp: s.offer, gen: s.gen }, true);
        }
        return;
      case 'decline':
        this.end(s, 'declined', false);
        return;
      case 'busy':
        if (s.phase === 'outgoing') this.end(s, 'busy', false);
        return;
      case 'hangup':
        if (s.peer && signal.device && s.peer !== signal.device) return;
        this.end(s, s.phase === 'incoming' ? 'missed' : signal.reason ?? 'hangup', false);
        return;
      case 'offer':
      case 'answer':
        if (s.phase === 'incoming' || !signal.sdp?.sdp) return;
        s.peer = s.peer ?? signal.device;
        this.enqueue(s, () => this.onDescription(s, signal.type as 'offer' | 'answer', signal.sdp, signal.gen ?? s.gen + 1));
        return;
      case 'ice': {
        const list = signal.candidates ?? (signal.candidate ? [signal.candidate] : []);
        this.enqueue(s, async () => {
          for (const c of list) if (c?.candidate) await this.addIce(s, c);
        });
        return;
      }
      case 'restart':
        if (s.role === 'caller') this.requestRestart(s);
        return;
    }
  }

  private onInvite(signal: Extract<CallSignal, { type: 'invite' }>): void {
    const id = signal.callId;
    if (this.finished.has(id)) return;
    const kind: CallKind = signal.kind === 'video' ? 'video' : 'audio';
    const s = this.session;
    if (s) {
      if (s.id === id) {
        if (s.phase === 'incoming') this.send(s, { type: 'ringing' });
        return;
      }
      if (s.role === 'caller' && s.phase === 'outgoing') {
        // Both called at once. The same side yields on both phones.
        if (winsGlare(this.opts.meId, this.opts.otherId)) {
          this.invite(s);
          return;
        }
        this.end(s, 'replaced', false, true);
        this.earlyAnswers.add(id);
      } else {
        this.sendRaw({ type: 'busy', callId: id, from: this.opts.meId, device: this.device });
        return;
      }
    }
    this.ring(id, kind, false);
  }

  private enqueue(s: Session, work: () => Promise<void>): void {
    s.queue = s.queue.then(async () => {
      if (!this.current(s)) return;
      try {
        await work();
      } catch {
        // Retries and the connect/reconnect timers cover a failed step.
      }
    });
  }

  // ---- media ----

  private async openMedia(s: Session): Promise<boolean> {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(mediaConstraints(s.kind) as MediaStreamConstraints);
      if (!this.current(s)) {
        releaseStream(stream);
        return false;
      }
      s.local = stream;
      stream.getAudioTracks().forEach((t) => { t.enabled = !this.snapshot.muted; });
      stream.getVideoTracks().forEach((t) => { t.enabled = !this.snapshot.cameraOff; });
      this.emit();
      return true;
    } catch {
      return false;
    }
  }

  private mediaError(s: Session): string | null {
    if (!this.current(s)) return null;
    this.end(s, 'failed', s.role === 'callee');
    return s.kind === 'video'
      ? 'Couldn’t open the microphone or camera. Close other apps using them and try again.'
      : 'Couldn’t open the microphone. Close other apps using it and try again.';
  }

  private async openPeer(s: Session): Promise<void> {
    if (s.pc) return;
    const iceServers = await s.ice;
    if (!this.current(s) || s.pc) return;
    let pc: RTCPeerConnection;
    try {
      pc = new RTCPeerConnection({ iceServers, bundlePolicy: 'max-bundle' });
    } catch {
      pc = new RTCPeerConnection({ iceServers: defaultIceServers() });
    }
    s.pc = pc;
    s.local?.getTracks().forEach((track) => pc.addTrack(track, s.local!));
    pc.onicecandidate = (event) => {
      if (!event.candidate || !this.current(s)) return;
      s.outIce.push(event.candidate.toJSON());
      // Batch candidates so a burst doesn't flood the realtime channel.
      if (!s.outIceTimer) {
        s.outIceTimer = setTimeout(() => {
          s.outIceTimer = null;
          if (this.current(s) && s.outIce.length) this.send(s, { type: 'ice', candidates: s.outIce.splice(0) }, true);
        }, 120);
      }
    };
    pc.ontrack = (event) => {
      if (!this.current(s)) return;
      if (event.streams[0]) s.remote = event.streams[0];
      else if (s.remote) s.remote.addTrack(event.track);
      else s.remote = new MediaStream([event.track]);
      this.emit();
    };
    pc.oniceconnectionstatechange = () => {
      if (this.current(s) && s.pc === pc) this.onIceState(s, pc);
    };
  }

  private onIceState(s: Session, pc: RTCPeerConnection): void {
    const state = pc.iceConnectionState;
    this.snapshot = { ...this.snapshot, iceState: state };
    if (state === 'connected' || state === 'completed') {
      this.disarm(s, 'connect');
      this.disarm(s, 'giveup');
      this.disarm(s, 'restart');
      if (!this.snapshot.connectedAt) {
        this.snapshot = { ...this.snapshot, connectedAt: Date.now() };
        markSystemCallActive(s.id, s.role === 'caller');
        if (s.kind === 'video') void preferSpeakerIfNoHeadset();
        this.capVideo(pc);
      }
      this.setPhase(s, 'active');
      this.watchQuality(s);
      return;
    }
    this.emit();
    if (state !== 'disconnected' && state !== 'failed') return;
    if (s.phase === 'active') {
      this.setPhase(s, 'reconnecting');
      this.arm(s, 'giveup', RECONNECT_GIVE_UP_MS, () => this.end(s, 'failed', true));
    }
    // Brief drops often heal on their own.
    this.arm(s, 'restart', state === 'failed' ? 0 : 2500, () => this.recover(s));
  }

  private recover(s: Session): void {
    if (!this.current(s) || s.phase === 'active') return;
    this.requestRestart(s);
    this.arm(s, 'restart', 6000, () => this.recover(s));
  }

  private capVideo(pc: RTCPeerConnection): void {
    try {
      for (const sender of pc.getSenders()) {
        if (sender.track?.kind !== 'video') continue;
        const params = sender.getParameters();
        if (!params.encodings?.length) continue;
        params.encodings[0].maxBitrate = 900_000;
        sender.setParameters(params).catch(() => {});
      }
    } catch {
      // Optional.
    }
  }

  private watchQuality(s: Session): void {
    this.arm(s, 'stats', SYNC_MS, async () => {
      const pc = s.pc;
      if (!pc) return;
      try {
        const stats = new Map<string, Record<string, any>>();
        (await pc.getStats()).forEach((r: Record<string, any>) => stats.set(r.id, r));
        let pair: Record<string, any> | undefined;
        let lost = 0;
        let received = 0;
        for (const r of stats.values()) {
          if (r.type === 'transport' && r.selectedCandidatePairId) pair = stats.get(r.selectedCandidatePairId);
          if (!pair && r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded') pair = r;
          if (r.type === 'inbound-rtp' && r.kind === 'audio') {
            lost += r.packetsLost ?? 0;
            received += r.packetsReceived ?? 0;
          }
        }
        if (!this.current(s)) return;
        const dLost = Math.max(0, lost - s.lost);
        const dRecv = Math.max(0, received - s.received);
        s.lost = lost;
        s.received = received;
        const relay = pair
          ? stats.get(pair.localCandidateId)?.candidateType === 'relay' || stats.get(pair.remoteCandidateId)?.candidateType === 'relay'
          : false;
        const weak = (dLost + dRecv > 50 && dLost / (dLost + dRecv) > 0.08) || (pair?.currentRoundTripTime ?? 0) > 0.8;
        if (relay !== this.snapshot.usingRelay || weak !== this.snapshot.weak) this.patch({ usingRelay: relay, weak });
      } catch {
        // Stats are optional.
      }
      if (this.current(s)) this.watchQuality(s);
    });
  }

  // ---- negotiation: only the caller offers, so offers never collide ----

  private async callerAccepted(s: Session): Promise<void> {
    if (s.phase !== 'outgoing') return;
    stopTones();
    this.disarm(s, 'ring');
    this.disarm(s, 'invite');
    this.setPhase(s, 'connecting');
    this.arm(s, 'connect', CONNECT_TIMEOUT_MS, () => this.end(s, 'failed', true));
    void this.writeStatus(s.id, 'active');
    await this.openPeer(s);
    await this.makeOffer(s, false);
  }

  private requestRestart(s: Session): void {
    if (!s.pc) return;
    const now = Date.now();
    if (now - s.lastRestart < 3000) return;
    s.lastRestart = now;
    if (s.role === 'callee') this.send(s, { type: 'restart' }, true);
    else this.enqueue(s, () => this.makeOffer(s, true));
  }

  private async makeOffer(s: Session, restart: boolean): Promise<void> {
    const pc = s.pc;
    if (!pc) return;
    const offer = await pc.createOffer({ iceRestart: restart });
    if (!this.current(s)) return;
    const sdp: Sdp = { type: 'offer', sdp: tuneOpus(offer.sdp ?? '') };
    await pc.setLocalDescription(sdp as RTCSessionDescriptionInit);
    if (!this.current(s)) return;
    s.gen += 1;
    s.offer = sdp;
    this.sendOffer(s, s.gen);
  }

  private sendOffer(s: Session, gen: number): void {
    if (!s.offer || s.gen !== gen) return;
    this.send(s, { type: 'offer', sdp: s.offer, gen }, true);
    this.arm(s, 'retry', RETRY_MS, () => this.sendOffer(s, gen));
  }

  private async onDescription(s: Session, type: 'offer' | 'answer', sdp: Sdp, gen: number): Promise<void> {
    const pc = s.pc;
    if (!pc) return;
    if (type === 'answer') {
      if (s.role !== 'caller' || !s.offer || gen !== s.gen) return;
      await pc.setRemoteDescription(sdp as RTCSessionDescriptionInit);
      s.offer = null;
      this.disarm(s, 'retry');
      await this.flushIce(s);
      return;
    }
    if (s.role !== 'callee' || gen < s.gen) return;
    if (gen === s.gen && s.answer) {
      this.send(s, { type: 'answer', sdp: s.answer, gen }, true);
      return;
    }
    await pc.setRemoteDescription(sdp as RTCSessionDescriptionInit);
    s.gen = gen;
    this.disarm(s, 'retry');
    await this.flushIce(s);
    const answer = await pc.createAnswer();
    const out: Sdp = { type: 'answer', sdp: tuneOpus(answer.sdp ?? '') };
    await pc.setLocalDescription(out as RTCSessionDescriptionInit);
    if (!this.current(s)) return;
    s.answer = out;
    this.send(s, { type: 'answer', sdp: out, gen }, true);
  }

  private async addIce(s: Session, c: Candidate): Promise<void> {
    if (!s.pc || !s.pc.remoteDescription) {
      if (s.pendingIce.length < 100) s.pendingIce.push(c);
      return;
    }
    try {
      await s.pc.addIceCandidate(c as RTCIceCandidateInit);
    } catch {
      // One stale candidate doesn't matter.
    }
  }

  private async flushIce(s: Session): Promise<void> {
    for (const c of s.pendingIce.splice(0)) await this.addIce(s, c);
  }

  // ---- database, the fallback for lost signals ----

  private async insertRow(s: Session): Promise<boolean> {
    const work = supabase
      .from('calls')
      .insert({ id: s.id, caller: this.opts.meId, callee: this.opts.otherId, kind: s.kind, status: 'ringing' })
      .then(({ error }) => !error);
    return withTimeout(work, 10000, false);
  }

  /** undefined means the lookup failed; null means there is no such call. */
  private async readRow(id: string): Promise<Row | null | undefined> {
    const work = supabase.from('calls').select(COLUMNS).eq('id', id).maybeSingle()
      .then(({ data, error }) => (error ? undefined : ((data as Row | null) ?? null)));
    return withTimeout<Row | null | undefined>(work, 6000, undefined);
  }

  private async claim(s: Session): Promise<'ok' | 'taken' | 'over' | 'unknown'> {
    const work = supabase.from('calls').update({ status: 'active' }).eq('id', s.id).eq('status', 'ringing').select('id')
      .then(({ data, error }) => (error ? null : (data?.length ?? 0) > 0));
    const won = await withTimeout<boolean | null>(work, 5000, null);
    if (won === null) return 'unknown';
    if (won) return 'ok';
    const row = await this.readRow(s.id);
    if (row === undefined) return 'unknown';
    return row?.status === 'active' ? 'taken' : 'over';
  }

  private async writeStatus(id: string, status: Status): Promise<void> {
    const final = FINAL.includes(status);
    const from: Status[] = status === 'ended' ? ['ringing', 'active'] : ['ringing'];
    const patch = final ? { status, ended_at: new Date().toISOString() } : { status };
    const work = supabase.from('calls').update(patch).eq('id', id).in('status', from).then(({ error }) => !error);
    if (!(await withTimeout(work, 8000, false)) && final) this.unsent.push({ id, status });
  }

  private async sync(): Promise<void> {
    if (this.stopped) return;
    for (const item of this.unsent.splice(0)) void this.writeStatus(item.id, item.status);
    const s = this.session;
    if (s) {
      if (!(await s.row)) return;
      const row = await this.readRow(s.id);
      if (row && this.current(s)) this.onRow(row);
      return;
    }
    const since = new Date(Date.now() - RING_TIMEOUT_MS).toISOString();
    const { data } = await supabase.from('calls').select(COLUMNS)
      .eq('callee', this.opts.meId).eq('caller', this.opts.otherId).eq('status', 'ringing')
      .gte('created_at', since).order('created_at', { ascending: false }).limit(1);
    const row = (data as Row[] | null)?.[0];
    if (row) this.onRow(row);
  }

  private onRow(row: Row): void {
    if (this.stopped || !row.id) return;
    const s = this.session;
    if (!s) {
      if (row.status !== 'ringing' || row.callee !== this.opts.meId || row.caller !== this.opts.otherId) return;
      if (this.finished.has(row.id) || this.checking.has(row.id)) return;
      const age = Date.now() - Date.parse(row.created_at);
      if (age > RING_TIMEOUT_MS) return;
      this.ring(row.id, row.kind === 'video' ? 'video' : 'audio', false, Math.max(0, age) || 0);
      return;
    }
    if (row.id !== s.id) {
      if (s.phase === 'outgoing' && row.status === 'ringing' && row.caller === this.opts.otherId && row.callee === this.opts.meId
        && Date.now() - Date.parse(row.created_at) < RING_TIMEOUT_MS) {
        this.onInvite({ type: 'invite', callId: row.id, uuid: row.id, from: row.caller, kind: row.kind, callerName: this.opts.otherName });
      }
      return;
    }
    if (FINAL.includes(row.status)) {
      this.end(s, row.status === 'missed' || row.status === 'declined' ? row.status : 'hangup', false);
    } else if (row.status === 'active' && s.phase === 'incoming') {
      this.end(s, 'replaced', false);
    } else if (row.status === 'active' && s.role === 'callee' && s.pc) {
      s.recorded = true;
    }
  }

  private armSync(s: Session): void {
    this.arm(s, 'sync', SYNC_MS, () => {
      void this.sync().catch(() => {});
      this.armSync(s);
    });
  }

  private async wakeCallee(callId: string): Promise<void> {
    try {
      const session = (await supabase.auth.getSession()).data.session;
      if (!session) return;
      await fetch(`${SUPABASE_URL}/functions/v1/call-push`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          apikey: SUPABASE_ANON_KEY,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ callId }),
      });
    } catch {
      // Realtime still rings the other phone while the app is open.
    }
  }

  // ---- teardown ----

  private end(s: Session, reason: CallEndReason, notify: boolean, silent = false): void {
    if (!this.current(s)) return;
    const was = s.phase;
    const unanswered = was === 'outgoing' || was === 'incoming';
    if (notify) {
      if (reason === 'declined') this.send(s, { type: 'decline' });
      else this.send(s, { type: 'hangup', reason });
    }
    this.session = null;
    this.finished.add(s.id);
    s.timers.forEach((t) => clearTimeout(t));
    s.timers.clear();
    if (s.outIceTimer) clearTimeout(s.outIceTimer);

    // Release media first; the network write can wait.
    if (s.pc) {
      s.pc.onicecandidate = null;
      s.pc.ontrack = null;
      s.pc.oniceconnectionstatechange = null;
      try { s.pc.close(); } catch { /* closed */ }
      s.pc = null;
    }
    releaseStream(s.local);
    s.local = null;
    s.remote = null;
    stopTones();
    stopCallAudio();

    const shown: CallEndReason = unanswered && reason === 'hangup' ? 'missed' : reason;
    endSystemCall(s.id, shown);

    let status: Status | null = 'ended';
    if (reason === 'replaced') status = s.role === 'caller' ? 'ended' : null;
    else if (reason === 'declined') status = 'declined';
    else if (unanswered) status = 'missed';
    else if (was === 'connecting' && s.role === 'callee' && !s.recorded && !notify) status = null;
    if (status) {
      const final = status;
      void s.row.then((exists) => (exists ? this.writeStatus(s.id, final) : undefined));
    }
    if (silent) return;

    this.snapshot = { ...this.snapshot, phase: 'ended', endReason: shown };
    this.emit();
    this.resetTimer = setTimeout(() => {
      this.resetTimer = null;
      if (this.session) return;
      this.snapshot = emptySnapshot(this.opts.otherName);
      this.emit();
    }, shown === 'replaced' ? 400 : 1600);
  }

  // ---- plumbing ----

  private arm(s: Session, name: string, ms: number, fn: () => void): void {
    this.disarm(s, name);
    if (!this.current(s)) return;
    s.timers.set(name, setTimeout(() => {
      s.timers.delete(name);
      if (this.current(s)) fn();
    }, ms));
  }

  private disarm(s: Session, name: string): void {
    const t = s.timers.get(name);
    if (t) clearTimeout(t);
    s.timers.delete(name);
  }

  private setPhase(s: Session, phase: CallPhase): void {
    s.phase = phase;
    this.patch({ phase });
  }

  private patch(partial: Partial<CallSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...partial };
    this.emit();
  }

  private emit(): void {
    for (const listener of this.listeners) listener(this.snapshot);
  }
}

export function callsSupported(): boolean {
  return typeof RTCPeerConnection !== 'undefined';
}
