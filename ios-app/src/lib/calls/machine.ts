import type { CallEndReason, CallKind, CallPhase, CallSignal } from './types.ts';

export type MachineState = {
  phase: CallPhase;
  callId: string | null;
  kind: CallKind;
  role: 'caller' | 'callee' | null;
  endReason: CallEndReason | null;
};

export const idleMachine = (): MachineState => ({
  phase: 'idle',
  callId: null,
  kind: 'audio',
  role: null,
  endReason: null,
});

export function startOutgoing(kind: CallKind, callId: string): MachineState {
  return { phase: 'outgoing', callId, kind, role: 'caller', endReason: null };
}

export function receiveInvite(state: MachineState, signal: Extract<CallSignal, { type: 'invite' }>): MachineState | 'busy' {
  if (state.phase !== 'idle' && state.phase !== 'ended') return 'busy';
  return { phase: 'incoming', callId: signal.callId, kind: signal.kind, role: 'callee', endReason: null };
}

export function acceptLocal(state: MachineState): MachineState {
  if (state.phase !== 'incoming') return state;
  return { ...state, phase: 'connecting' };
}

export function remoteAccepted(state: MachineState, callId: string): MachineState {
  if (state.callId !== callId || state.phase !== 'outgoing') return state;
  return { ...state, phase: 'connecting' };
}

export function markActive(state: MachineState): MachineState {
  if (state.phase !== 'connecting' && state.phase !== 'reconnecting' && state.phase !== 'outgoing') return state;
  return { ...state, phase: 'active', endReason: null };
}

export function markReconnecting(state: MachineState): MachineState {
  if (state.phase !== 'active' && state.phase !== 'connecting') return state;
  return { ...state, phase: 'reconnecting' };
}

export function endCall(state: MachineState, reason: CallEndReason): MachineState {
  if (state.phase === 'idle') return state;
  return { ...state, phase: 'ended', endReason: reason };
}

export function resetIfEnded(state: MachineState): MachineState {
  return state.phase === 'ended' ? idleMachine() : state;
}

export function isLive(phase: CallPhase): boolean {
  return phase === 'outgoing' || phase === 'incoming' || phase === 'connecting' || phase === 'active' || phase === 'reconnecting';
}
