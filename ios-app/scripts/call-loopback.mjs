/**
 * Two-client WebRTC loopback in Chromium.
 * Uses the same media constraints and STUN list as the app.
 * Optional TURN: set TURN_URL, TURN_USERNAME, TURN_CREDENTIAL.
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

const frogRun = frog.evaluate(async ({ iceServers, forceRelay, wantVideo }) => {
  const bc = new BroadcastChannel('flarmo-loopback');
  const wait = (type) => new Promise((resolve) => {
    const on = (event) => {
      if (event.data?.type === type) {
        bc.removeEventListener('message', on);
        resolve(event.data);
      }
    };
    bc.addEventListener('message', on);
  });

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
  pc.onicecandidate = (event) => {
    if (event.candidate) {
      candidates.push(event.candidate.candidate);
      bc.postMessage({ type: 'ice-a', candidate: event.candidate.toJSON() });
    }
  };
  bc.addEventListener('message', async (event) => {
    if (event.data?.type === 'answer') await pc.setRemoteDescription(event.data.sdp);
    if (event.data?.type === 'ice-b' && event.data.candidate) await pc.addIceCandidate(event.data.candidate);
  });
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  bc.postMessage({ type: 'offer', sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } });
  await wait('answer');
  const connected = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 25000);
    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
        clearTimeout(timer);
        resolve(true);
      }
    };
  });
  const audio = local.getAudioTracks()[0];
  const settings = audio.getSettings?.() ?? {};
  local.getTracks().forEach((track) => track.stop());
  pc.close();
  bc.close();
  return {
    connected,
    ice: pc.iceConnectionState,
    echoCancellation: settings.echoCancellation ?? true,
    noiseSuppression: settings.noiseSuppression ?? true,
    video: local.getVideoTracks().length > 0,
    relayCandidate: candidates.some((item) => item.includes(' relay ')),
    candidates,
  };
}, { iceServers, forceRelay: process.env.FORCE_RELAY === '1', wantVideo });

const haileyRun = hailey.evaluate(async ({ iceServers, forceRelay, wantVideo }) => {
  const bc = new BroadcastChannel('flarmo-loopback');
  const local = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    video: wantVideo ? { width: 320, height: 240 } : false,
  });
  const pc = new RTCPeerConnection({
    iceServers,
    iceTransportPolicy: forceRelay ? 'relay' : 'all',
  });
  local.getTracks().forEach((track) => pc.addTrack(track, local));
  pc.onicecandidate = (event) => {
    if (event.candidate) bc.postMessage({ type: 'ice-b', candidate: event.candidate.toJSON() });
  };
  bc.addEventListener('message', async (event) => {
    if (event.data?.type === 'offer') {
      await pc.setRemoteDescription(event.data.sdp);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      bc.postMessage({ type: 'answer', sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } });
    }
    if (event.data?.type === 'ice-a' && event.data.candidate) await pc.addIceCandidate(event.data.candidate);
  });
  await new Promise((resolve) => setTimeout(resolve, 26000));
  local.getTracks().forEach((track) => track.stop());
  pc.close();
  bc.close();
}, { iceServers, forceRelay: process.env.FORCE_RELAY === '1', wantVideo });

const [result] = await Promise.all([frogRun, haileyRun]);

await browser.close();
server.close();

if (!result.connected) {
  console.error('loopback failed', result);
  process.exit(1);
}
console.log(JSON.stringify({ ok: true, ...result, turn: iceServers.length > 1 }, null, 2));
