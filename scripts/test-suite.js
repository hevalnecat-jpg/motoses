const assert = require('assert');
const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');

const TEST_PORT = 3457;
process.env.PORT = String(TEST_PORT);

async function testWasmBinary() {
  const wasmPath = path.join(__dirname, '..', 'public', 'assets', 'rnnoise-v2.wasm');
  assert(fs.existsSync(wasmPath), 'rnnoise-v2.wasm must exist');
  const bytes = fs.readFileSync(wasmPath);

  let memoryRef = null;
  const { instance } = await WebAssembly.instantiate(bytes, {
    a: {
      b: (dest, src, num) => new Uint8Array(memoryRef.buffer).copyWithin(dest, src, src + num),
      a: (requestedSize) => {
        const delta = requestedSize - memoryRef.buffer.byteLength;
        if (delta <= 0) return 1;
        memoryRef.grow((delta + 65535) >>> 16);
        return 1;
      }
    }
  });

  const exp = instance.exports;
  memoryRef = exp.c;
  exp.d();
  const state = exp.h(0);
  const inPtr = exp.e(480 * 4);
  const outPtr = exp.e(480 * 4);

  // Measure wind + engine noise suppression
  let last = 0;
  let windVadSum = 0;
  let windInSq = 0;
  let windOutSq = 0;
  for (let f = 0; f < 80; f++) {
    const f32 = new Float32Array(memoryRef.buffer);
    const inOff = inPtr >> 2;
    const outOff = outPtr >> 2;
    for (let i = 0; i < 480; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.04 * white) / 1.04;
      const t = (f * 480 + i) / 48000;
      const s = (last * 2.8 + 0.35 * Math.sin(2 * Math.PI * 68 * t)) * 0.16 * 32768;
      f32[inOff + i] = s;
      if (f >= 30) windInSq += s * s;
    }
    const vad = exp.j(state, outPtr, inPtr);
    if (f >= 30) {
      windVadSum += vad;
      const f32After = new Float32Array(memoryRef.buffer);
      for (let i = 0; i < 480; i++) windOutSq += f32After[outOff + i] ** 2;
    }
  }
  const avgWindVad = windVadSum / 50;
  const reductionDb = 20 * Math.log10(Math.sqrt(windInSq) / Math.max(1e-6, Math.sqrt(windOutSq)));

  // Measure harmonic human voice preservation
  let voiceVadSum = 0;
  for (let f = 0; f < 50; f++) {
    const f32 = new Float32Array(memoryRef.buffer);
    const inOff = inPtr >> 2;
    for (let i = 0; i < 480; i++) {
      const t = (f * 480 + i) / 48000;
      f32[inOff + i] = (0.5 * Math.sin(2 * Math.PI * 165 * t) + 0.35 * Math.sin(2 * Math.PI * 330 * t) + 0.2 * Math.sin(2 * Math.PI * 660 * t)) * 0.18 * 32768;
    }
    const vad = exp.j(state, outPtr, inPtr);
    if (f >= 20) voiceVadSum += vad;
  }
  const avgVoiceVad = voiceVadSum / 30;

  exp.i(state);
  exp.f(inPtr);
  exp.f(outPtr);

  assert(reductionDb > 60, `Expected >60 dB wind/engine suppression, got ${reductionDb.toFixed(1)} dB`);
  assert(avgWindVad < 0.08, `Expected wind VAD < 0.08, got ${avgWindVad.toFixed(4)}`);
  assert(avgVoiceVad > 0.9, `Expected voice VAD > 0.90, got ${avgVoiceVad.toFixed(4)}`);

  console.log(`PASS [WASM RNNoise v0.2] Wind/Engine suppression: -${reductionDb.toFixed(1)} dB | Wind VAD: ${avgWindVad.toFixed(4)} | Voice VAD: ${avgVoiceVad.toFixed(4)}`);
}

function connectWs() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}/ws`);
    const queue = [];
    const waiters = [];

    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString());
      if (waiters.length > 0) {
        const next = waiters.shift();
        next(msg);
      } else {
        queue.push(msg);
      }
    });

    ws.nextMsg = (timeoutMs = 3000) => {
      if (queue.length > 0) return Promise.resolve(queue.shift());
      return new Promise((res, rej) => {
        const timer = setTimeout(() => rej(new Error('WS message timeout')), timeoutMs);
        waiters.push((msg) => {
          clearTimeout(timer);
          res(msg);
        });
      });
    };

    ws.sendJson = (obj) => ws.send(JSON.stringify(obj));
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
  });
}

async function runTests() {
  await testWasmBinary();

  const { server, wss } = require('../server/index.js');
  await new Promise((r) => setTimeout(r, 250));

  try {
    // HTTP endpoints check
    const healthRes = await fetch(`http://127.0.0.1:${TEST_PORT}/api/health`);
    assert.strictEqual(healthRes.status, 200);
    const health = await healthRes.json();
    assert.strictEqual(health.ok, true);

    const wasmRes = await fetch(`http://127.0.0.1:${TEST_PORT}/assets/rnnoise-v2.wasm`);
    assert.strictEqual(wasmRes.status, 200);
    assert(wasmRes.headers.get('content-type').includes('application/wasm'));

    const inviteRes = await fetch(`http://127.0.0.1:${TEST_PORT}/kanal/438.250`);
    assert.strictEqual(inviteRes.status, 200);
    const html = await inviteRes.text();
    assert(html.includes('MotoSes'));

    console.log('PASS [HTTP] Health, WASM MIME type, and invite URL routes verified');

    // WebSocket multi-rider signaling check
    const leader = await connectWs();
    leader.sendJson({ type: 'join', roomCode: '438.250', name: 'Ahmet', pin: '1234' });
    const joined1 = await leader.nextMsg();
    assert.strictEqual(joined1.type, 'room-joined');
    assert.strictEqual(joined1.isLeader, true);
    assert.strictEqual(joined1.roomCode, '438.250');

    // Room preview API while leader is inside
    const previewRes = await fetch(`http://127.0.0.1:${TEST_PORT}/api/room/438.250`);
    const preview = await previewRes.json();
    assert.strictEqual(preview.exists, true);
    assert.strictEqual(preview.peerCount, 1);
    assert.strictEqual(preview.requiresPin, true);
    assert.strictEqual(preview.leaderName, 'Ahmet');

    // Wrong PIN rejection
    const intruder = await connectWs();
    intruder.sendJson({ type: 'join', roomCode: '438.250', name: 'Misafir', pin: '0000' });
    const errMsg = await intruder.nextMsg();
    assert.strictEqual(errMsg.type, 'error');
    assert.strictEqual(errMsg.code, 'WRONG_PIN');
    intruder.close();

    // Rider 2 joins with correct PIN
    const rider2 = await connectWs();
    rider2.sendJson({ type: 'join', roomCode: '438.250', name: 'Mehmet', pin: '1234' });
    const joined2 = await rider2.nextMsg();
    assert.strictEqual(joined2.type, 'room-joined');
    assert.strictEqual(joined2.isLeader, false);
    assert.strictEqual(joined2.peers.length, 1);

    const peerJoinedForLeader = await leader.nextMsg();
    assert.strictEqual(peerJoinedForLeader.type, 'peer-joined');
    assert.strictEqual(peerJoinedForLeader.peer.name, 'Mehmet');

    // WebRTC offer relay
    leader.sendJson({ type: 'webrtc-offer', targetId: joined2.selfId, payload: { type: 'offer', sdp: 'v=0' } });
    const relayedOffer = await rider2.nextMsg();
    assert.strictEqual(relayedOffer.type, 'webrtc-offer');
    assert.strictEqual(relayedOffer.fromId, joined1.selfId);

    // Leader remote mute
    leader.sendJson({ type: 'leader-mute', targetId: joined2.selfId });
    const forceMute = await rider2.nextMsg();
    assert.strictEqual(forceMute.type, 'force-mute');

    // Leadership transfer when leader disconnects
    leader.close();
    const peerLeft = await rider2.nextMsg();
    assert.strictEqual(peerLeft.type, 'peer-left');
    assert.strictEqual(peerLeft.newLeaderId, joined2.selfId);

    // Final cleanup check
    rider2.close();
    await new Promise((r) => setTimeout(r, 150));
    const healthAfter = await (await fetch(`http://127.0.0.1:${TEST_PORT}/api/health`)).json();
    assert.strictEqual(healthAfter.rooms, 0);
    assert.strictEqual(healthAfter.peers, 0);

    console.log('PASS [WebSocket] Room creation, PIN security, WebRTC signaling relay, leader mute, leadership transfer & cleanup verified');
  } finally {
    wss.close();
    server.close();
  }
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
