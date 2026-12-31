import { AppState, Platform } from 'react-native';
import * as Network from 'expo-network';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '@/lib/config';
import { supabase } from '@/lib/supabase';
import { loadIceServers } from '@/lib/calls/ice';
import {
  acceptLocal,
  endCall,
  idleMachine,
  isLive,
  markActive,
  markReconnecting,
  receiveInvite,
  remoteAccepted,
  startOutgoing,
  type MachineState,
} from '@/lib/calls/machine';
import { ensureCallPermissions } from '@/lib/calls/permissions';
import { setCallSpeaker, startCallAudio, stopCallAudio } from '@/lib/calls/audioRoute';
import {
  endSystemCall,
  markSystemCallActive,
  setSystemMuted,
  showIncomingSystemCall,
  startOutgoingSystemCall,
} from '@/lib/calls/systemCall';
import {
  RING_TIMEOUT_MS,
  RECONNECT_GIVE_UP_MS,
  callTopic,
  legacyCallTopic,
  mediaConstraints,
  newCallId,
  type CallEndReason,
  type CallKind,
  type CallSignal,
  type CallSnapshot,
  type IceServer,
} from '@/lib/calls/types';

type Listener = (snapshot: CallSnapshot) => void;

type EngineOpts = {
  meId: string;
  meName: string;
  otherId: string;
  otherName: string;
};

function emptySnapshot(): CallSnapshot {
  return {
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
}

export class CallEngine {
  private opts: EngineOpts;
  private machine: MachineState = idleMachine();
  private snapshot: CallSnapshot = emptySnapshot();
  private listeners = new Set<Listener>();
  private channel: RealtimeChannel | null = null;
  private extraChannel: RealtimeChannel | null = null;
  private pc: RTCPeerConnection | null = null;
  private local: MediaStream | null = null;
  private remote: MediaStream | null = null;
  private pendingIce: RTCIceCandidateInit[] = [];
  private ringTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private iceServers: IceServer[] = [];
  private makingOffer = false;
  private ignoreOffer = false;
  private polite = false;
  private networkSub: { remove: () => void } | null = null;
  private appSub: { remove: () => void } | null = null;
  private lastNetwork = '';

  localStream: MediaStream | null = null;
  remoteStream: MediaStream | null = null;

  constructor(opts: EngineOpts) {
    this.opts = opts;
    this.snapshot.remoteName = opts.otherName;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => this.listeners.delete(listener);
  }

  async start(): Promise<void> {
    this.iceServers = await loadIceServers();
    await this.join();
    this.networkSub = Network.addNetworkStateListener((state) => {
      const key = `${state.type ?? ''}:${state.isConnected ? '1' : '0'}`;
      if (this.lastNetwork && this.lastNetwork !== key && isLive(this.machine.phase) && this.machine.phase !== 'incoming') {
        void this.restartIce();
      }
      this.lastNetwork = key;
    });
    this.appSub = AppState.addEventListener('change', (next) => {
      if (next === 'active' && (this.machine.phase === 'active' || this.machine.phase === 'reconnecting')) {
        void this.restartIce();
      }
    });
  }

  stop(): void {
    this.hangup('hangup');
    this.networkSub?.remove();
    this.appSub?.remove();
    if (this.channel) supabase.removeChannel(this.channel);
    if (this.extraChannel) supabase.removeChannel(this.extraChannel);
    this.channel = null;
    this.extraChannel = null;
  }

  async place(kind: CallKind): Promise<string | null> {
    if (isLive(this.machine.phase)) return 'A call is already in progress.';
    const permission = await ensureCallPermissions(kind);
    if (!permission.ok) return permission.message;
    const callId = newCallId();
    this.machine = startOutgoing(kind, callId);
    this.polite = false;
    this.patch({
      phase: 'outgoing',
      callId,
      uuid: callId,
      kind,
      role: 'caller',
      speaker: kind === 'video',
      cameraOff: false,
      muted: false,
      endReason: null,
    });
    startOutgoingSystemCall(callId, this.opts.otherName, kind);
    startCallAudio(kind, kind === 'video');
    await this.openMedia(kind);
    await this.send({
      type: 'invite',
      callId,
      uuid: callId,
      from: this.opts.meId,
      kind,
      callerName: this.opts.meName,
    });
    await this.recordCall('ringing');
    void this.wakeCallee(callId);
    this.armRingTimeout();
    return null;
  }

  async accept(): Promise<string | null> {
    if (this.machine.phase !== 'incoming' || !this.machine.callId) return 'No incoming call.';
    const permission = await ensureCallPermissions(this.machine.kind);
    if (!permission.ok) {
      await this.decline();
      return permission.message;
    }
    const callId = this.machine.callId;
    this.machine = acceptLocal(this.machine);
    this.patch({ phase: 'connecting' });
    startCallAudio(this.machine.kind, this.machine.kind === 'video');
    await this.openMedia(this.machine.kind);
    await this.send({ type: 'accept', callId, from: this.opts.meId });
    await this.recordCall('active');
    this.clearRingTimeout();
    return null;
  }

  async decline(): Promise<void> {
    if (!this.machine.callId) return;
    await this.send({ type: 'decline', callId: this.machine.callId, from: this.opts.meId });
    await this.finish('declined', 'declined');
  }

  hangup(reason: CallEndReason = 'hangup'): void {
    if (!isLive(this.machine.phase) || !this.machine.callId) {
      this.cleanupMedia();
      return;
    }
    void this.send({ type: 'hangup', callId: this.machine.callId, from: this.opts.meId, reason });
    void this.finish(reason, reason === 'hangup' && this.machine.phase === 'outgoing' ? 'missed' : 'ended');
  }

  setMuted(muted: boolean): void {
    this.local?.getAudioTracks().forEach((track) => {
      track.enabled = !muted;
    });
    setSystemMuted(this.snapshot.uuid, muted);
    this.patch({ muted });
  }

  setSpeaker(speaker: boolean): void {
    setCallSpeaker(speaker);
    this.patch({ speaker });
  }

  setCameraOff(cameraOff: boolean): void {
    this.local?.getVideoTracks().forEach((track) => {
      track.enabled = !cameraOff;
    });
    this.patch({ cameraOff });
  }

  async handleRemotePush(payload: Record<string, unknown>): Promise<void> {
    const callId = typeof payload.callId === 'string' ? payload.callId : typeof payload.uuid === 'string' ? payload.uuid : null;
    const kind = payload.kind === 'video' ? 'video' : 'audio';
    const callerName = typeof payload.callerName === 'string' ? payload.callerName : this.opts.otherName;
    if (!callId) return;
    await this.onSignal({
      type: 'invite',
      callId,
      uuid: callId,
      from: this.opts.otherId,
      kind,
      callerName,
    });
  }

  private async join(): Promise<void> {
    await supabase.realtime.setAuth();
    const listen = (topic: string) => {
      const channel = supabase.channel(topic, { config: { private: true, broadcast: { self: false } } });
      channel.on('broadcast', { event: 'signal' }, ({ payload }) => {
        const signal = payload as CallSignal;
        if (!signal?.type || signal.from === this.opts.meId) return;
        void this.onSignal(signal);
      });
      channel.subscribe((status) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setTimeout(() => {
            void this.join();
          }, 2500);
        }
      });
      return channel;
    };
    if (this.channel) supabase.removeChannel(this.channel);
    if (this.extraChannel) supabase.removeChannel(this.extraChannel);
    this.channel = listen(callTopic(this.opts.meId, this.opts.otherId));
    this.extraChannel = listen(legacyCallTopic());
  }

  private async onSignal(signal: CallSignal): Promise<void> {
    if (signal.type === 'invite') {
      const next = receiveInvite(this.machine, signal);
      if (next === 'busy') {
        await this.send({ type: 'busy', callId: signal.callId, from: this.opts.meId });
        return;
      }
      this.machine = next;
      this.polite = true;
      this.patch({
        phase: 'incoming',
        callId: signal.callId,
        uuid: signal.uuid,
        kind: signal.kind,
        role: 'callee',
        remoteName: signal.callerName || this.opts.otherName,
        speaker: signal.kind === 'video',
        endReason: null,
      });
      showIncomingSystemCall(signal.uuid, signal.callerName || this.opts.otherName, signal.kind);
      await this.send({ type: 'ringing', callId: signal.callId, from: this.opts.meId });
      this.armRingTimeout();
      return;
    }
    if (!this.machine.callId || signal.callId !== this.machine.callId) return;
    if (signal.type === 'ringing') return;
    if (signal.type === 'accept') {
      this.machine = remoteAccepted(this.machine, signal.callId);
      this.patch({ phase: 'connecting' });
      this.clearRingTimeout();
      await this.ensurePeer();
      await this.createOffer();
      return;
    }
    if (signal.type === 'decline' || signal.type === 'busy' || signal.type === 'hangup') {
      const reason: CallEndReason = signal.type === 'busy' ? 'busy' : signal.type === 'decline' ? 'declined' : signal.reason;
      const missed = this.machine.phase === 'incoming' || this.machine.phase === 'outgoing';
      await this.finish(missed && reason === 'hangup' ? 'missed' : reason, missed ? 'missed' : 'ended');
      return;
    }
    if (signal.type === 'offer' || signal.type === 'answer') {
      await this.ensurePeer();
      await this.onDescription(signal.sdp, signal.type === 'offer');
      return;
    }
    if (signal.type === 'ice' && signal.candidate?.candidate) {
      await this.addIce(signal.candidate);
      return;
    }
    if (signal.type === 'restart') {
      await this.restartIce(false);
    }
  }

  private async openMedia(kind: CallKind): Promise<void> {
    const constraints = mediaConstraints(kind);
    this.local = await navigator.mediaDevices.getUserMedia(constraints as MediaStreamConstraints);
    this.localStream = this.local;
    this.patch({});
  }

  private async ensurePeer(): Promise<void> {
    if (this.pc) return;
    if (!this.iceServers.length) this.iceServers = await loadIceServers();
    const pc = new RTCPeerConnection({ iceServers: this.iceServers, iceCandidatePoolSize: 4 });
    this.pc = pc;
    this.local?.getTracks().forEach((track) => pc.addTrack(track, this.local!));
    pc.onicecandidate = (event) => {
      if (!event.candidate || !this.machine.callId) return;
      void this.send({
        type: 'ice',
        callId: this.machine.callId,
        from: this.opts.meId,
        candidate: event.candidate.toJSON(),
      });
    };
    pc.ontrack = (event) => {
      const stream = event.streams[0] ?? new MediaStream([event.track]);
      this.remote = stream;
      this.remoteStream = stream;
      this.patch({});
    };
    pc.oniceconnectionstatechange = () => {
      const state = pc.iceConnectionState;
      this.patch({ iceState: state });
      if (state === 'connected' || state === 'completed') {
        this.clearReconnectTimer();
        this.machine = markActive(this.machine);
        this.patch({ phase: 'active' });
        if (this.snapshot.uuid) markSystemCallActive(this.snapshot.uuid);
        void this.noteRelay(pc);
      } else if (state === 'disconnected' || state === 'failed') {
        this.machine = markReconnecting(this.machine);
        this.patch({ phase: this.machine.phase });
        void this.restartIce();
        this.armReconnectGiveUp();
      }
    };
  }

  private async createOffer(): Promise<void> {
    if (!this.pc || !this.machine.callId) return;
    this.makingOffer = true;
    try {
      const offer = await this.pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: this.machine.kind === 'video' });
      await this.pc.setLocalDescription(offer);
      await this.send({ type: 'offer', callId: this.machine.callId, from: this.opts.meId, sdp: { type: offer.type, sdp: offer.sdp } });
    } finally {
      this.makingOffer = false;
    }
  }

  private async onDescription(sdp: { type: string; sdp?: string }, isOffer: boolean): Promise<void> {
    if (!this.pc || !this.machine.callId) return;
    const collision = isOffer && (this.makingOffer || this.pc.signalingState !== 'stable');
    this.ignoreOffer = !this.polite && collision;
    if (this.ignoreOffer) return;
    await this.pc.setRemoteDescription(sdp as RTCSessionDescriptionInit);
    await this.flushIce();
    if (isOffer) {
      const answer = await this.pc.createAnswer();
      await this.pc.setLocalDescription(answer);
      await this.send({ type: 'answer', callId: this.machine.callId, from: this.opts.meId, sdp: { type: answer.type, sdp: answer.sdp } });
    }
  }

  private async addIce(candidate: RTCIceCandidateInit): Promise<void> {
    if (!this.pc || !this.pc.remoteDescription) {
      this.pendingIce.push(candidate);
      return;
    }
    try {
      await this.pc.addIceCandidate(candidate);
    } catch {
      if (!this.ignoreOffer) throw new Error('ice');
    }
  }

  private async flushIce(): Promise<void> {
    const queued = this.pendingIce.splice(0);
    for (const candidate of queued) await this.addIce(candidate);
  }

  private async restartIce(notify = true): Promise<void> {
    if (!this.pc || !this.machine.callId) return;
    if (notify) await this.send({ type: 'restart', callId: this.machine.callId, from: this.opts.meId });
    try {
      this.pc.restartIce?.();
      if (!this.polite) await this.createOffer();
    } catch {
      // The give-up timer ends the call if media never returns.
    }
  }

  private async noteRelay(pc: RTCPeerConnection): Promise<void> {
    try {
      const stats = await pc.getStats();
      let relay = false;
      stats.forEach((report) => {
        const row = report as { type?: string; candidateType?: string; state?: string };
        if (row.type === 'local-candidate' && row.candidateType === 'relay') relay = true;
        if (row.type === 'candidate-pair' && row.state === 'succeeded' && row.candidateType === 'relay') relay = true;
      });
      this.patch({ usingRelay: relay });
    } catch {
      // Stats are optional.
    }
  }

  private async send(signal: CallSignal): Promise<void> {
    if (!this.channel) await this.join();
    await this.channel?.send({ type: 'broadcast', event: 'signal', payload: signal });
    await this.extraChannel?.send({ type: 'broadcast', event: 'signal', payload: signal });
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

  private async recordCall(status: 'ringing' | 'active' | 'ended' | 'missed' | 'declined'): Promise<void> {
    if (!this.machine.callId) return;
    const row = {
      id: this.machine.callId,
      caller: this.machine.role === 'caller' ? this.opts.meId : this.opts.otherId,
      callee: this.machine.role === 'caller' ? this.opts.otherId : this.opts.meId,
      kind: this.machine.kind,
      status,
      ended_at: status === 'ended' || status === 'missed' || status === 'declined' ? new Date().toISOString() : null,
    };
    await supabase.from('calls').upsert(row, { onConflict: 'id' });
  }

  private async finish(reason: CallEndReason, status: 'ended' | 'missed' | 'declined'): Promise<void> {
    this.clearRingTimeout();
    this.clearReconnectTimer();
    await this.recordCall(status).catch(() => {});
    endSystemCall(this.snapshot.uuid);
    this.cleanupMedia();
    this.machine = endCall(this.machine, reason);
    this.patch({ phase: 'ended', endReason: reason });
    setTimeout(() => {
      if (this.machine.phase === 'ended') {
        this.machine = idleMachine();
        this.localStream = null;
        this.remoteStream = null;
        this.snapshot = { ...emptySnapshot(), remoteName: this.opts.otherName };
        this.emit();
      }
    }, 1600);
  }

  private cleanupMedia(): void {
    this.local?.getTracks().forEach((track) => track.stop());
    this.pc?.close();
    this.pc = null;
    this.local = null;
    this.remote = null;
    this.localStream = null;
    this.remoteStream = null;
    this.pendingIce = [];
    stopCallAudio();
  }

  private armRingTimeout(): void {
    this.clearRingTimeout();
    this.ringTimer = setTimeout(() => {
      if (this.machine.phase === 'incoming' || this.machine.phase === 'outgoing') {
        void this.send({ type: 'hangup', callId: this.machine.callId!, from: this.opts.meId, reason: 'missed' });
        void this.finish('missed', 'missed');
      }
    }, RING_TIMEOUT_MS);
  }

  private clearRingTimeout(): void {
    if (this.ringTimer) clearTimeout(this.ringTimer);
    this.ringTimer = null;
  }

  private armReconnectGiveUp(): void {
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      if (this.machine.phase === 'reconnecting') this.hangup('failed');
    }, RECONNECT_GIVE_UP_MS);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  private patch(partial: Partial<CallSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...partial, phase: partial.phase ?? this.machine.phase };
    this.emit();
  }

  private emit(): void {
    for (const listener of this.listeners) listener(this.snapshot);
  }
}

export function callsSupported(): boolean {
  if (Platform.OS === 'web') return typeof RTCPeerConnection !== 'undefined';
  try {
    return typeof RTCPeerConnection !== 'undefined';
  } catch {
    return false;
  }
}
