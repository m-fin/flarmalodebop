import assert from 'node:assert/strict';
import test from 'node:test';
import {
  acceptLocal,
  endCall,
  idleMachine,
  isLive,
  markActive,
  markReconnecting,
  receiveInvite,
  remoteAccepted,
  resetIfEnded,
  startOutgoing,
} from './machine.ts';
import {
  callTopic,
  defaultIceServers,
  iceServersFromEnv,
  mediaConstraints,
  missedCallCopy,
  newCallId,
} from './types.ts';

test('call topic is stable for both pair orders', () => {
  assert.equal(callTopic('b', 'a'), 'flarm:call:a:b');
  assert.equal(callTopic('a', 'b'), 'flarm:call:a:b');
});

test('outgoing call moves to connecting when the other person accepts', () => {
  const started = startOutgoing('video', 'call-1');
  assert.equal(started.phase, 'outgoing');
  const connecting = remoteAccepted(started, 'call-1');
  assert.equal(connecting.phase, 'connecting');
  assert.equal(markActive(connecting).phase, 'active');
});

test('incoming invite is busy when a call is already live', () => {
  const live = startOutgoing('audio', 'call-1');
  const result = receiveInvite(live, {
    type: 'invite',
    callId: 'call-2',
    uuid: 'call-2',
    from: 'hailey',
    kind: 'audio',
    callerName: 'Hailey',
  });
  assert.equal(result, 'busy');
});

test('incoming invite can be accepted, then ends cleanly', () => {
  const incoming = receiveInvite(idleMachine(), {
    type: 'invite',
    callId: 'call-3',
    uuid: 'call-3',
    from: 'frog',
    kind: 'audio',
    callerName: 'Frog',
  });
  assert.notEqual(incoming, 'busy');
  if (incoming === 'busy') return;
  assert.equal(incoming.phase, 'incoming');
  const connecting = acceptLocal(incoming);
  assert.equal(connecting.phase, 'connecting');
  const ended = endCall(markActive(connecting), 'hangup');
  assert.equal(ended.phase, 'ended');
  assert.equal(ended.endReason, 'hangup');
  assert.equal(resetIfEnded(ended).phase, 'idle');
});

test('a dropped active call enters reconnecting and can recover', () => {
  const active = markActive(remoteAccepted(startOutgoing('audio', 'call-4'), 'call-4'));
  const reconnecting = markReconnecting(active);
  assert.equal(reconnecting.phase, 'reconnecting');
  assert.equal(markActive(reconnecting).phase, 'active');
  assert.equal(isLive(reconnecting.phase), true);
});

test('media constraints always ask for echo cancellation and noise suppression', () => {
  const audio = mediaConstraints('audio');
  assert.equal(audio.audio.echoCancellation, true);
  assert.equal(audio.audio.noiseSuppression, true);
  assert.equal(audio.audio.autoGainControl, true);
  assert.equal(audio.video, false);
  const video = mediaConstraints('video');
  assert.equal(typeof video.video, 'object');
});

test('ICE list always includes STUN and adds TURN only when configured', () => {
  assert.equal(defaultIceServers().length, 1);
  const withTurn = iceServersFromEnv({
    EXPO_PUBLIC_TURN_URL: 'turn:example.test:3478',
    EXPO_PUBLIC_TURN_USERNAME: 'frog',
    EXPO_PUBLIC_TURN_CREDENTIAL: 'secret',
  });
  assert.equal(withTurn.length, 2);
  assert.equal(withTurn[1].username, 'frog');
  assert.equal(iceServersFromEnv({ EXPO_PUBLIC_TURN_URL: 'turn:example.test:3478' }).length, 1);
});

test('call ids look like UUIDs and missed-call copy names the caller', () => {
  assert.match(newCallId(), /^[0-9a-f-]{36}$/);
  assert.equal(missedCallCopy('audio', 'Hailey'), 'Missed call from Hailey');
  assert.equal(missedCallCopy('video', 'Frog'), 'Missed video call from Frog');
});
