/**
 * Two-client WebRTC loopback in Chromium.
 * Uses the same media constraints and STUN list as the app.
 * Optional TURN: set TURN_URL, TURN_USERNAME, TURN_CREDENTIAL.
 * FORCE_RELAY=1 sets iceTransportPolicy to relay and requires a relay pair.
 *
 * Local coturn must allow loopback peers, or CREATE_PERMISSION to 127.0.0.1
 * fails with 403 Forbidden IP after a relay candidate is allocated.
 */
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { chromium } from 'playwright';

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, 'call-loopback.html'));

const iceServers = [{ urls: ['stun:stun.l.google.com:19302'] }];
if (process.env.TURN_URL && process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL) {
  iceServers.push({
    urls: process.env.TURN_URL,
    username: process.env.TURN_USERNAME,
    credential: process.env.TURN_CREDENTIAL,
  });
}

const server = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(html);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const url = `http://127.0.0.1:${port}/`;

const wantVideo = process.env.VIDEO === '1';
const forceRelay = process.env.FORCE_RELAY === '1';
const browser = await chromium.launch({
  args: [
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    '--autoplay-policy=no-user-gesture-required',
    '--allow-loopback-in-peer-connection',
  ],
});
const context = await browser.newContext({ permissions: ['microphone', 'camera'] });
const frog = await context.newPage();
const hailey = await context.newPage();
await frog.goto(url);
await hailey.goto(url);

const runPeer = (page, role) => page.evaluate(async ({ iceServers, forceRelay, wantVideo, role }) => {
  const bc = new BroadcastChannel('flarmo-loopback');
  const pending = [];
  const local = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    video: wantVideo ? { width: 320, height: 240 } : false,
  });
  const pc = new RTCPeerConnection({
    iceServers,
    iceTransportPolicy: forceRelay ? 'relay' : 'all',
  });
  local.getTracks().forEach((track) => pc.addTrack(track, local));
  const candidates = [];
  const addIce = async (candidate) => {
    if (!candidate) return;
    if (!pc.remoteDescription) {
      pending.push(candidate);
      return;
    }
    await pc.addIceCandidate(candidate);
  };
  const flushIce = async () => {
    while (pending.length) await addIce(pending.shift());
  };
  pc.onicecandidate = (event) => {
    if (!event.candidate) return;
    candidates.push(event.candidate.candidate);
    bc.postMessage({ type: `ice-${role}`, candidate: event.candidate.toJSON() });
  };
  bc.addEventListener('message', async (event) => {
    const data = event.data || {};
    if (role === 'hailey' && data.type === 'offer') {
      await pc.setRemoteDescription(data.sdp);
      await flushIce();
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      bc.postMessage({ type: 'answer', sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } });
    }
    if (role === 'frog' && data.type === 'answer') {
      await pc.setRemoteDescription(data.sdp);
      await flushIce();
    }
    if (data.type === (role === 'frog' ? 'ice-hailey' : 'ice-frog')) await addIce(data.candidate);
  });
  bc.postMessage({ type: `ready-${role}` });
  if (role === 'frog') {
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 3000);
      const onReady = (event) => {
        if (event.data?.type === 'ready-hailey') {
          bc.removeEventListener('message', onReady);
          clearTimeout(timer);
          resolve();
        }
      };
      bc.addEventListener('message', onReady);
    });
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    bc.postMessage({ type: 'offer', sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } });
  }
  const connected = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 20000);
    const check = () => {
      if (pc.connectionState === 'connected' || pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
        clearTimeout(timer);
        resolve(true);
      }
    };
    pc.addEventListener('connectionstatechange', check);
    pc.addEventListener('iceconnectionstatechange', check);
  });
  if (connected) await new Promise((resolve) => setTimeout(resolve, 1200));
  let inbound = null;
  let pair = null;
  const stats = await pc.getStats();
  stats.forEach((row) => {
    if (row.type === 'inbound-rtp' && (row.kind === 'audio' || row.kind === 'video') && (row.bytesReceived ?? 0) > (inbound?.bytesReceived ?? 0)) {
      inbound = row;
    }
    if (row.type === 'candidate-pair' && row.nominated && row.state === 'succeeded') pair = row;
  });
  const localCand = pair ? stats.get(pair.localCandidateId) : null;
  const remoteCand = pair ? stats.get(pair.remoteCandidateId) : null;
  const audio = local.getAudioTracks()[0];
  const settings = audio.getSettings?.() ?? {};
  const result = {
    role,
    connected,
    ice: pc.iceConnectionState,
    conn: pc.connectionState,
    echoCancellation: settings.echoCancellation ?? true,
    noiseSuppression: settings.noiseSuppression ?? true,
    video: local.getVideoTracks().length > 0,
    relayCandidate: candidates.some((item) => item.includes(' relay ')),
    localType: localCand?.candidateType ?? null,
    remoteType: remoteCand?.candidateType ?? null,
    bytesReceived: inbound?.bytesReceived ?? 0,
    candidates,
  };
  local.getTracks().forEach((track) => track.stop());
  pc.close();
  bc.close();
  return result;
}, { iceServers, forceRelay, wantVideo, role });

const [frogResult, haileyResult] = await Promise.all([runPeer(frog, 'frog'), runPeer(hailey, 'hailey')]);

await browser.close();
server.close();

const bothConnected = frogResult.connected && haileyResult.connected;
const relayPair = frogResult.localType === 'relay' && frogResult.remoteType === 'relay'
  && haileyResult.localType === 'relay' && haileyResult.remoteType === 'relay';
const media = frogResult.bytesReceived > 0 && haileyResult.bytesReceived > 0;
const ok = bothConnected && media && (!forceRelay || relayPair);

if (!ok) {
  console.error('loopback failed', { frogResult, haileyResult, forceRelay, relayPair, media });
  process.exit(1);
}
console.log(JSON.stringify({
  ok: true,
  turn: iceServers.length > 1,
  forceRelay,
  frog: frogResult,
  hailey: haileyResult,
}, null, 2));
