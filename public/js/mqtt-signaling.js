/**
 * MotoSes Serverless MQTT 3.1.1 over WSS Signaling Transport
 * Enables 100% serverless multi-rider WebRTC rooms on static HTTPS hosts (GitHub Pages, Netlify, Cloudflare Pages)
 * Features:
 * - Zero external dependencies (pure binary MQTT 3.1.1 over WebSocket)
 * - Dual-broker failover (EMQX WSS -> HiveMQ WSS)
 * - MQTT Last Will & Testament (LWT) for instant disconnect detection on mobile / tunnels
 * - SHA-256 Room + PIN topic isolation
 * - Deterministic leader election (earliest joinedAt)
 */

const BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt'
];

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function encodeUtf8String(str) {
  const bytes = encoder.encode(str);
  const out = new Uint8Array(2 + bytes.length);
  out[0] = (bytes.length >> 8) & 0xff;
  out[1] = bytes.length & 0xff;
  out.set(bytes, 2);
  return out;
}

function encodeRemainingLength(len) {
  const bytes = [];
  let x = len;
  do {
    let encodedByte = x % 128;
    x = Math.floor(x / 128);
    if (x > 0) encodedByte |= 0x80;
    bytes.push(encodedByte);
  } while (x > 0);
  return new Uint8Array(bytes);
}

function concatBytes(...arrays) {
  let total = 0;
  for (const a of arrays) total += a.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

function buildConnectPacket({ clientId, keepAlive = 30, willTopic, willMessage }) {
  const protoName = encodeUtf8String('MQTT');
  const protoLevel = new Uint8Array([4]); // MQTT 3.1.1
  let flags = 0x02; // Clean Session
  if (willTopic && willMessage) {
    flags |= 0x04; // Will Flag (QoS 0, Retain 0)
  }
  const connectFlags = new Uint8Array([flags]);
  const keepAliveBytes = new Uint8Array([(keepAlive >> 8) & 0xff, keepAlive & 0xff]);
  const clientIdBytes = encodeUtf8String(clientId);

  let payload = clientIdBytes;
  if (willTopic && willMessage) {
    payload = concatBytes(payload, encodeUtf8String(willTopic), encodeUtf8String(willMessage));
  }

  const varAndPayload = concatBytes(protoName, protoLevel, connectFlags, keepAliveBytes, payload);
  const remLen = encodeRemainingLength(varAndPayload.length);
  return concatBytes(new Uint8Array([0x10]), remLen, varAndPayload);
}

function buildSubscribePacket(packetId, topics) {
  const idBytes = new Uint8Array([(packetId >> 8) & 0xff, packetId & 0xff]);
  const parts = [idBytes];
  for (const topic of topics) {
    parts.push(encodeUtf8String(topic), new Uint8Array([0x00])); // QoS 0
  }
  const body = concatBytes(...parts);
  const remLen = encodeRemainingLength(body.length);
  return concatBytes(new Uint8Array([0x82]), remLen, body);
}

function buildPublishPacket(topic, messageStr) {
  const topicBytes = encodeUtf8String(topic);
  const msgBytes = encoder.encode(messageStr);
  const body = concatBytes(topicBytes, msgBytes);
  const remLen = encodeRemainingLength(body.length);
  return concatBytes(new Uint8Array([0x30]), remLen, body); // PUBLISH QoS 0
}

function buildPingReqPacket() {
  return new Uint8Array([0xc0, 0x00]);
}

function buildDisconnectPacket() {
  return new Uint8Array([0xe0, 0x00]);
}

async function computeRoomHash(roomCode, pin) {
  const input = `motoses-v1:${roomCode}:${pin || ''}`;
  if (window.crypto && window.crypto.subtle) {
    const hashBuf = await crypto.subtle.digest('SHA-256', encoder.encode(input));
    return [...new Uint8Array(hashBuf)]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .slice(0, 24);
  }
  // Fallback FNV-1a 64-bit-ish hex for non-secure contexts
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

function randomId(len = 12) {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  const arr = new Uint8Array(len);
  if (window.crypto && window.crypto.getRandomValues) {
    crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < len; i++) arr[i] = Math.floor(Math.random() * 256);
  }
  for (let i = 0; i < len; i++) out += chars[arr[i] % chars.length];
  return out;
}

export class MotoMqttSignaling {
  constructor(onEvent) {
    this.onEvent = onEvent;
    this.ws = null;
    this.brokerIdx = 0;
    this.packetId = 1;
    this.rxBuf = new Uint8Array(0);

    this.selfId = randomId(12);
    this.joinedAt = Date.now();
    this.roomCode = '';
    this.pin = '';
    this.topicPrefix = '';
    this.selfMeta = null;

    this.closed = false;
    this.connected = false;
    this.leaderOverrideId = null;
    this.peers = new Map(); // peerId -> { info, lastSeen }

    this.pingTimer = null;
    this.presenceTimer = null;
    this.pruneTimer = null;
    this.reconnectTimer = null;
    this.lastPingSentAt = 0;
  }

  async connect({ roomCode, name, pin, profile, aiOutgoing, muted, trackingActive }) {
    this.closed = false;
    this.roomCode = roomCode;
    this.pin = pin || '';
    this.joinedAt = Date.now();
    this.leaderOverrideId = null;
    this.selfMeta = {
      id: this.selfId,
      name,
      profile: profile || 'standard',
      aiOutgoing: aiOutgoing !== false,
      muted: Boolean(muted),
      speaking: false,
      trackingActive: trackingActive !== false,
      joinedAt: this.joinedAt
    };

    const hash = await computeRoomHash(roomCode, this.pin);
    this.topicPrefix = `motoses/v1/${hash}`;
    this._openBroker();
  }

  _openBroker() {
    this._clearTimers();
    if (this.ws) {
      try { this.ws.close(); } catch {}
      this.ws = null;
    }
    this.rxBuf = new Uint8Array(0);
    this.connected = false;

    const url = BROKERS[this.brokerIdx % BROKERS.length];
    const ws = new WebSocket(url, 'mqtt');
    ws.binaryType = 'arraybuffer';
    this.ws = ws;

    const connectTimeout = setTimeout(() => {
      if (!this.connected && ws === this.ws) {
        try { ws.close(); } catch {}
      }
    }, 6000);

    ws.onopen = () => {
      const lwtPayload = JSON.stringify({ type: 'leave', peerId: this.selfId });
      const pkt = buildConnectPacket({
        clientId: `motoses_${this.selfId}_${randomId(4)}`,
        keepAlive: 25,
        willTopic: `${this.topicPrefix}/room`,
        willMessage: lwtPayload
      });
      ws.send(pkt);
    };

    ws.onmessage = (event) => {
      const chunk = new Uint8Array(event.data);
      this.rxBuf = concatBytes(this.rxBuf, chunk);
      this._drainPackets(connectTimeout);
    };

    ws.onclose = () => {
      clearTimeout(connectTimeout);
      this._clearTimers();
      const wasConnected = this.connected;
      this.connected = false;
      if (this.closed) return;

      if (!wasConnected) {
        this.brokerIdx = (this.brokerIdx + 1) % BROKERS.length;
      }
      this.onEvent({ type: 'transport-reconnecting' });
      this.reconnectTimer = setTimeout(() => {
        if (!this.closed) this._openBroker();
      }, wasConnected ? 1500 : 1200);
    };

    ws.onerror = () => {
      // onclose handles failover
    };
  }

  _drainPackets(connectTimeout) {
    while (this.rxBuf.length >= 2) {
      const header = this.rxBuf[0];
      let multiplier = 1;
      let remLen = 0;
      let offset = 1;
      let complete = false;

      while (offset < this.rxBuf.length && offset <= 4) {
        const byte = this.rxBuf[offset++];
        remLen += (byte & 0x7f) * multiplier;
        multiplier *= 128;
        if ((byte & 0x80) === 0) {
          complete = true;
          break;
        }
      }

      if (!complete || this.rxBuf.length < offset + remLen) {
        return; // Wait for rest of MQTT packet
      }

      const body = this.rxBuf.slice(offset, offset + remLen);
      this.rxBuf = this.rxBuf.slice(offset + remLen);
      const packetType = header >> 4;

      if (packetType === 2) {
        // CONNACK
        clearTimeout(connectTimeout);
        if (body.length >= 2 && body[1] === 0) {
          this._onMqttConnected();
        } else {
          try { this.ws.close(); } catch {}
        }
      } else if (packetType === 3) {
        // PUBLISH
        this._handlePublish(header, body);
      } else if (packetType === 13) {
        // PINGRESP
        if (this.lastPingSentAt > 0) {
          this.onEvent({ type: 'pong', ts: this.lastPingSentAt });
        }
      }
    }
  }

  _onMqttConnected() {
    this.connected = true;
    this.peers.clear();

    const subPkt = buildSubscribePacket(this.packetId++, [
      `${this.topicPrefix}/room`,
      `${this.topicPrefix}/to/${this.selfId}`
    ]);
    this.ws.send(subPkt);

    // Emit room-joined immediately; remote peers discover each other via hello/welcome
    this.onEvent({
      type: 'room-joined',
      selfId: this.selfId,
      roomCode: this.roomCode,
      requiresPin: Boolean(this.pin),
      isLeader: true,
      leaderId: this.selfId,
      peers: []
    });

    // Announce presence to room
    this._publish(`${this.topicPrefix}/room`, {
      type: 'hello',
      peer: this.selfMeta
    });

    // Heartbeat presence every 6s so late joiners and tunnel recoveries sync reliably
    this.presenceTimer = setInterval(() => {
      if (!this.connected) return;
      this._publish(`${this.topicPrefix}/room`, {
        type: 'heartbeat',
        peer: this.selfMeta,
        leaderOverrideId: this.leaderOverrideId
      });
    }, 6000);

    // MQTT keepalive ping every 18s
    this.pingTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.lastPingSentAt = Date.now();
        this.ws.send(buildPingReqPacket());
      }
    }, 18000);

    // Prune timed-out peers (if LWT didn't fire)
    this.pruneTimer = setInterval(() => {
      const now = Date.now();
      for (const [peerId, rec] of this.peers.entries()) {
        if (now - rec.lastSeen > 22000) {
          this._removePeer(peerId, 'timeout');
        }
      }
    }, 5000);
  }

  _handlePublish(header, body) {
    if (body.length < 2) return;
    const topicLen = (body[0] << 8) | body[1];
    let pos = 2 + topicLen;
    if (pos > body.length) return;
    const qos = (header >> 1) & 0x03;
    if (qos > 0) pos += 2; // skip packet identifier

    const payloadStr = decoder.decode(body.slice(pos));
    let msg;
    try {
      msg = JSON.parse(payloadStr);
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;

    switch (msg.type) {
      case 'hello':
      case 'welcome':
      case 'heartbeat': {
        const peer = msg.peer;
        if (!peer || !peer.id || peer.id === this.selfId) return;
        const existed = this.peers.has(peer.id);
        this.peers.set(peer.id, { info: { ...peer, isLeader: false }, lastSeen: Date.now() });
        if (
          msg.leaderOverrideId &&
          (msg.leaderOverrideId === this.selfId || this.peers.has(msg.leaderOverrideId))
        ) {
          this.leaderOverrideId = msg.leaderOverrideId;
        }
        this._recomputeLeader();

        if (!existed) {
          const leaderId = this._getLeaderId();
          this.onEvent({
            type: 'peer-joined',
            leaderId,
            peer: { ...peer, isLeader: peer.id === leaderId }
          });
        }
        // Reply immediately with welcome + current GPS sync so newcomer learns about us within ~100ms
        if (msg.type === 'hello') {
          this._publish(`${this.topicPrefix}/to/${peer.id}`, {
            type: 'welcome',
            peer: this.selfMeta,
            leaderOverrideId: this.leaderOverrideId
          });
          this.onEvent({ type: 'request-gps-sync', targetId: peer.id });
        }
        break;
      }

      case 'leave': {
        if (msg.peerId && msg.peerId !== this.selfId) {
          this._removePeer(msg.peerId, 'left');
        }
        break;
      }

      case 'peer-state': {
        if (!msg.peerId || msg.peerId === this.selfId) return;
        const rec = this.peers.get(msg.peerId);
        if (rec) {
          rec.lastSeen = Date.now();
          Object.assign(rec.info, {
            speaking: Boolean(msg.speaking),
            muted: Boolean(msg.muted),
            profile: msg.profile || rec.info.profile,
            aiOutgoing: typeof msg.aiOutgoing === 'boolean' ? msg.aiOutgoing : rec.info.aiOutgoing
          });
        }
        this.onEvent(msg);
        break;
      }

      case 'convoy-gps': {
        if (!msg.peerId || msg.peerId === this.selfId) return;
        const rec = this.peers.get(msg.peerId);
        if (rec) {
          rec.lastSeen = Date.now();
          rec.info.trackingActive = true;
        }
        this.onEvent(msg);
        break;
      }

      case 'convoy-tracking': {
        if (!msg.peerId || msg.peerId === this.selfId) return;
        const rec = this.peers.get(msg.peerId);
        if (rec) {
          rec.lastSeen = Date.now();
          rec.info.trackingActive = Boolean(msg.trackingActive);
        }
        this.onEvent(msg);
        break;
      }

      case 'leader-changed': {
        if (msg.leaderId) {
          this.leaderOverrideId = msg.leaderId;
          this._recomputeLeader(msg.leaderName);
        }
        break;
      }

      case 'webrtc-offer':
      case 'webrtc-answer':
      case 'webrtc-ice':
      case 'force-mute':
      case 'kicked': {
        if (msg.fromId === this.selfId) return;
        this.onEvent(msg);
        break;
      }

      default:
        break;
    }
  }

  _getLeaderId() {
    if (
      this.leaderOverrideId &&
      (this.leaderOverrideId === this.selfId || this.peers.has(this.leaderOverrideId))
    ) {
      return this.leaderOverrideId;
    }
    let bestId = this.selfId;
    let bestTs = this.joinedAt;
    for (const [id, rec] of this.peers.entries()) {
      const ts = rec.info.joinedAt || Number.MAX_SAFE_INTEGER;
      if (ts < bestTs || (ts === bestTs && id < bestId)) {
        bestTs = ts;
        bestId = id;
      }
    }
    return bestId;
  }

  _recomputeLeader(leaderName) {
    const leaderId = this._getLeaderId();
    for (const [id, rec] of this.peers.entries()) {
      rec.info.isLeader = id === leaderId;
    }
    this.onEvent({ type: 'leader-sync', leaderId, leaderName });
  }

  _removePeer(peerId, reason) {
    if (!this.peers.has(peerId)) return;
    this.peers.delete(peerId);
    if (this.leaderOverrideId === peerId) this.leaderOverrideId = null;
    const leaderId = this._getLeaderId();
    for (const [id, rec] of this.peers.entries()) {
      rec.info.isLeader = id === leaderId;
    }
    this.onEvent({
      type: 'peer-left',
      peerId,
      reason,
      newLeaderId: leaderId
    });
  }

  sendToPeer(targetId, msg) {
    this._publish(`${this.topicPrefix}/to/${targetId}`, {
      ...msg,
      fromId: this.selfId
    });
  }

  sendPeerState(state) {
    if (this.selfMeta) {
      if (typeof state.speaking === 'boolean') this.selfMeta.speaking = state.speaking;
      if (typeof state.muted === 'boolean') this.selfMeta.muted = state.muted;
      if (typeof state.profile === 'string') this.selfMeta.profile = state.profile;
      if (typeof state.aiOutgoing === 'boolean') this.selfMeta.aiOutgoing = state.aiOutgoing;
    }
    this._publish(`${this.topicPrefix}/room`, {
      type: 'peer-state',
      peerId: this.selfId,
      speaking: this.selfMeta ? this.selfMeta.speaking : false,
      muted: this.selfMeta ? this.selfMeta.muted : false,
      profile: this.selfMeta ? this.selfMeta.profile : 'standard',
      aiOutgoing: this.selfMeta ? this.selfMeta.aiOutgoing : true
    });
  }

  sendConvoyGps(sample) {
    if (!sample || typeof sample.lat !== 'number' || typeof sample.lon !== 'number') return;
    if (this.selfMeta) this.selfMeta.trackingActive = true;
    this._publish(`${this.topicPrefix}/room`, {
      type: 'convoy-gps',
      peerId: this.selfId,
      name: this.selfMeta ? this.selfMeta.name : 'Sürücü',
      lat: Number(sample.lat.toFixed(7)),
      lon: Number(sample.lon.toFixed(7)),
      accuracy: Math.round(sample.accuracy || 10),
      speed: typeof sample.speedMps === 'number' ? Number(sample.speedMps.toFixed(2)) : null,
      heading: typeof sample.headingDeg === 'number' ? Math.round(sample.headingDeg) : null,
      ts: sample.ts || Date.now()
    });
  }

  sendConvoyTracking(trackingActive) {
    const active = Boolean(trackingActive);
    if (this.selfMeta) this.selfMeta.trackingActive = active;
    this._publish(`${this.topicPrefix}/room`, {
      type: 'convoy-tracking',
      peerId: this.selfId,
      trackingActive: active
    });
  }

  assignLeader(targetId, leaderName = '') {
    if (this._getLeaderId() !== this.selfId) return;
    this.leaderOverrideId = targetId;
    this._recomputeLeader(leaderName);
    this._publish(`${this.topicPrefix}/room`, {
      type: 'leader-changed',
      leaderId: targetId,
      leaderName
    });
  }

  leaderMutePeer(targetId) {
    if (this._getLeaderId() !== this.selfId) return;
    this._publish(`${this.topicPrefix}/to/${targetId}`, {
      type: 'force-mute',
      byLeader: this.selfMeta ? this.selfMeta.name : 'Sürüş Lideri'
    });
  }

  leaderKickPeer(targetId) {
    if (this._getLeaderId() !== this.selfId) return;
    this._publish(`${this.topicPrefix}/to/${targetId}`, {
      type: 'kicked',
      message: 'Sürüş lideri tarafından kanaldan çıkarıldınız.'
    });
    this._removePeer(targetId, 'kicked');
  }

  close() {
    this.closed = true;
    this._clearTimers();
    if (this.connected && this.ws && this.ws.readyState === WebSocket.OPEN) {
      this._publish(`${this.topicPrefix}/room`, {
        type: 'leave',
        peerId: this.selfId
      });
      try { this.ws.send(buildDisconnectPacket()); } catch {}
    }
    this.connected = false;
    this.peers.clear();
    if (this.ws) {
      try { this.ws.close(); } catch {}
      this.ws = null;
    }
  }

  _publish(topic, obj) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(buildPublishPacket(topic, JSON.stringify(obj)));
    } catch {}
  }

  _clearTimers() {
    if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null; }
    if (this.presenceTimer) { clearInterval(this.presenceTimer); this.presenceTimer = null; }
    if (this.pruneTimer) { clearInterval(this.pruneTimer); this.pruneTimer = null; }
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
  }
}
