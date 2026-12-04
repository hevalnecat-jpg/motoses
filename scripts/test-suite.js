const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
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

  let voiceVadSum = 0;
  for (let f = 0; f < 50; f++) {
    const f32 = new Float32Array(memoryRef.buffer);
    const inOff = inPtr >> 2;
    for (let i = 0; i < 480; i++) {
      const t = (f * 480 + i) / 48000;
      f32[inOff + i] =
        (0.5 * Math.sin(2 * Math.PI * 165 * t) +
          0.35 * Math.sin(2 * Math.PI * 330 * t) +
          0.2 * Math.sin(2 * Math.PI * 660 * t)) *
        0.18 *
        32768;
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

  console.log(
    `PASS [Phase 1 · WASM RNNoise v0.2] Wind/Engine suppression: -${reductionDb.toFixed(1)} dB | Wind VAD: ${avgWindVad.toFixed(4)} | Voice VAD: ${avgVoiceVad.toFixed(4)}`
  );
}

async function testConvoyMathAndEngine() {
  const base = path.join(__dirname, '..', 'public', 'js', 'convoy');
  const { geodesicDistance, enuToLatLon, projectPointOnSegment, formatDistanceTr } = await import(
    pathToFileURL(path.join(base, 'geodesy.js')).href
  );
  const { MotoGpsFilter } = await import(pathToFileURL(path.join(base, 'gps-filter.js')).href);
  const { ConvoyEngine } = await import(pathToFileURL(path.join(base, 'convoy-engine.js')).href);

  // 1. WGS-84 Geodesy
  const refLat = 41.0422;
  const refLon = 29.0083;
  for (const targetM of [100, 150, 300, 600, 1450]) {
    const p = enuToLatLon(targetM * 0.6, targetM * 0.8, refLat, refLon);
    const measured = geodesicDistance(refLat, refLon, p.lat, p.lon);
    assert(Math.abs(measured - targetM) < 0.08, `Expected ~${targetM}m, got ${measured}`);
  }
  assert.strictEqual(formatDistanceTr(100.2), '100 m');
  assert.strictEqual(formatDistanceTr(599.7), '600 m');
  assert.strictEqual(formatDistanceTr(1250), '1.25 km');

  const tailPt = enuToLatLon(0, -600, refLat, refLon);
  const midOff = enuToLatLon(25, -300, refLat, refLon);
  const proj = projectPointOnSegment(midOff.lat, midOff.lon, refLat, refLon, tailPt.lat, tailPt.lon);
  assert(Math.abs(proj.t - 0.5) < 0.01);
  assert(Math.abs(proj.crossTrackM - 25) < 0.2);

  // 2. 4-Stage Motorcycle GNSS Filter
  const t0 = 1700000000000;
  const filter = new MotoGpsFilter();
  for (let i = 0; i < 6; i++) {
    const pos = enuToLatLon(0, i * 25, refLat, refLon);
    filter.pushSample({ lat: pos.lat, lon: pos.lon, accuracy: 6, speed: 25, heading: 0, ts: t0 + i * 1000 });
  }
  const spikePos = enuToLatLon(160, 6 * 25 + 110, refLat, refLon);
  const spikeRes = filter.pushSample({
    lat: spikePos.lat,
    lon: spikePos.lon,
    accuracy: 8,
    speed: 25,
    heading: 0,
    ts: t0 + 6000
  });
  assert.strictEqual(spikeRes.spikeRejected, true, 'Multipath +190m spike must be rejected');
  assert.strictEqual(filter.stats.rejectedSpikes, 1);

  // 3. ConvoyEngine Dynamic Tail & Active/Passive Isolation
  const engine = new ConvoyEngine({ selfId: 'leader-1', leaderId: 'leader-1' });
  engine.upsertRider({ id: 'leader-1', name: 'Ahmet', isSelf: true, joinedAt: 1000, trackingActive: true });
  engine.ingestGps('leader-1', { lat: refLat, lon: refLon, accuracy: 5, speed: 20, heading: 0, ts: t0 });

  const riders = [
    { id: 'r1', name: 'Burak', dist: 100 },
    { id: 'r2', name: 'Emre', dist: 150 },
    { id: 'r3', name: 'Zeynep', dist: 300 },
    { id: 'r4', name: 'Mert', dist: 600 }
  ];
  riders.forEach((r, idx) => {
    engine.upsertRider({ id: r.id, name: r.name, joinedAt: 2000 + idx * 100, trackingActive: true });
    const p = enuToLatLon(0, -r.dist, refLat, refLon);
    engine.ingestGps(r.id, { lat: p.lat, lon: p.lon, accuracy: 5, speed: 20, heading: 0, ts: t0 });
  });

  let snap = engine.getSnapshot(t0);
  assert.strictEqual(snap.tailRider.id, 'r4');
  assert.strictEqual(snap.participants.map((p) => p.distanceText).join(', '), '100 m, 150 m, 300 m, 600 m');

  // Dynamic overtake: r4 moves to 180m, r3 drops to 650m
  engine.ingestGps('r4', { ...enuToLatLon(0, -180, refLat, refLon), accuracy: 5, speed: 22, heading: 0, ts: t0 + 15000 });
  engine.ingestGps('r3', { ...enuToLatLon(0, -650, refLat, refLon), accuracy: 5, speed: 18, heading: 0, ts: t0 + 15000 });
  engine.ingestGps('leader-1', { lat: refLat, lon: refLon, accuracy: 5, speed: 20, heading: 0, ts: t0 + 15000 });
  engine.ingestGps('r1', { ...enuToLatLon(0, -100, refLat, refLon), accuracy: 5, speed: 20, heading: 0, ts: t0 + 15000 });
  engine.ingestGps('r2', { ...enuToLatLon(0, -150, refLat, refLon), accuracy: 5, speed: 20, heading: 0, ts: t0 + 15000 });

  snap = engine.getSnapshot(t0 + 15000);
  assert.strictEqual(snap.tailRider.id, 'r3', 'En Gerideki Kişi must dynamically switch to r3');

  // Active -> Passive switch on r3
  engine.setRiderTrackingActive('r3', false);
  snap = engine.getSnapshot(t0 + 15000);
  assert.strictEqual(snap.tailRider.id, 'r4', 'Passive rider must leave convoy line');
  assert.strictEqual(snap.passiveRiders.length, 1);

  console.log(
    'PASS [Phase 2 · Geodesy, Kalman Filter & ConvoyEngine] WGS-84 Vincenty, +190m spike rejection, dynamic tail swap & Active/Passive verified'
  );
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
  await testConvoyMathAndEngine();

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

    const leafletRes = await fetch(`http://127.0.0.1:${TEST_PORT}/vendor/leaflet/leaflet.js`);
    assert.strictEqual(leafletRes.status, 200);

    const inviteRes = await fetch(`http://127.0.0.1:${TEST_PORT}/kanal/438.250`);
    assert.strictEqual(inviteRes.status, 200);
    const html = await inviteRes.text();
    assert(html.includes('Konvoy Haritası'));

    console.log('PASS [HTTP] Health, RNNoise WASM, vendored Leaflet 1.9.4, and invite URL routes verified');

    // Unified WebSocket signaling check (Voice + Convoy GPS)
    const leader = await connectWs();
    leader.sendJson({ type: 'join', roomCode: '438.250', name: 'Ahmet', pin: '1234', trackingActive: true });
    const joined1 = await leader.nextMsg();
    assert.strictEqual(joined1.type, 'room-joined');
    assert.strictEqual(joined1.isLeader, true);

    // Leader broadcasts initial GPS position
    leader.sendJson({
      type: 'convoy-gps',
      lat: 41.1745,
      lon: 29.0385,
      accuracy: 5,
      speed: 22,
      heading: 45,
      ts: Date.now()
    });
    await new Promise((r) => setTimeout(r, 50));

    // Wrong PIN rejection
    const intruder = await connectWs();
    intruder.sendJson({ type: 'join', roomCode: '438.250', name: 'Misafir', pin: '0000' });
    const errMsg = await intruder.nextMsg();
    assert.strictEqual(errMsg.type, 'error');
    assert.strictEqual(errMsg.code, 'WRONG_PIN');
    intruder.close();

    // Rider 2 joins with correct PIN & receives cached Leader GPS immediately
    const rider2 = await connectWs();
    rider2.sendJson({ type: 'join', roomCode: '438.250', name: 'Mehmet', pin: '1234', trackingActive: true });
    const joined2 = await rider2.nextMsg();
    assert.strictEqual(joined2.type, 'room-joined');
    assert.strictEqual(joined2.isLeader, false);
    assert.strictEqual(joined2.peers.length, 1);
    assert(joined2.peers[0].lastGps && joined2.peers[0].lastGps.lat === 41.1745);

    const peerJoinedForLeader = await leader.nextMsg();
    assert.strictEqual(peerJoinedForLeader.type, 'peer-joined');

    // WebRTC voice offer relay
    leader.sendJson({ type: 'webrtc-offer', targetId: joined2.selfId, payload: { type: 'offer', sdp: 'v=0' } });
    const relayedOffer = await rider2.nextMsg();
    assert.strictEqual(relayedOffer.type, 'webrtc-offer');

    // Convoy GPS + Active/Passive relay over the same socket
    rider2.sendJson({ type: 'convoy-gps', lat: 41.1701, lon: 29.0321, accuracy: 6, speed: 20, heading: 45, ts: Date.now() });
    const relayedGps = await leader.nextMsg();
    assert.strictEqual(relayedGps.type, 'convoy-gps');
    assert.strictEqual(relayedGps.peerId, joined2.selfId);

    rider2.sendJson({ type: 'convoy-tracking', trackingActive: false });
    const relayedTrack = await leader.nextMsg();
    assert.strictEqual(relayedTrack.type, 'convoy-tracking');
    assert.strictEqual(relayedTrack.trackingActive, false);

    // Leader remote mute
    leader.sendJson({ type: 'leader-mute', targetId: joined2.selfId });
    const forceMute = await rider2.nextMsg();
    assert.strictEqual(forceMute.type, 'force-mute');

    // Leadership transfer when leader disconnects
    leader.close();
    const peerLeft = await rider2.nextMsg();
    assert.strictEqual(peerLeft.type, 'peer-left');
    assert.strictEqual(peerLeft.newLeaderId, joined2.selfId);

    rider2.close();
    await new Promise((r) => setTimeout(r, 150));
    const healthAfter = await (await fetch(`http://127.0.0.1:${TEST_PORT}/api/health`)).json();
    assert.strictEqual(healthAfter.rooms, 0);
    assert.strictEqual(healthAfter.peers, 0);

    console.log(
      'PASS [Unified WebSocket] Voice WebRTC signaling + Convoy GPS cache/relay + Active/Passive sync + leader transfer verified'
    );
  } finally {
    wss.close();
    server.close();
  }
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
