const http = require('http');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const compression = require('compression');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = parseInt(process.env.PORT || '3000', 10);
const MAX_ROOM_SIZE = parseInt(process.env.MAX_ROOM_SIZE || '16', 10);

const app = express();
app.disable('x-powered-by');
app.use(
  compression({
    threshold: 1024,
    filter(req, res) {
      const type = res.getHeader('Content-Type');
      if (type && String(type).includes('application/wasm')) return true;
      return compression.filter(req, res);
    }
  })
);
app.use(express.json());

// Serve static assets with proper WASM content-type and caching
const publicDir = path.join(__dirname, '..', 'public');
app.use(
  express.static(publicDir, {
    setHeaders(res, filePath) {
      if (filePath.endsWith('.wasm')) {
        res.setHeader('Content-Type', 'application/wasm');
        res.setHeader('Cache-Control', 'public, max-age=604800');
      } else if (filePath.endsWith('rnnoise-worklet.js')) {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
      }
    }
  })
);

/**
 * Room state map:
 * code -> {
 *   code: string,
 *   pin: string,
 *   createdAt: number,
 *   leaderId: string,
 *   peers: Map<string, PeerRecord>
 * }
 */
const rooms = new Map();

function normalizeRoomCode(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9._-]/g, '')
    .slice(0, 24);
}

function sanitizeName(raw) {
  if (typeof raw !== 'string') return 'Sürücü';
  const cleaned = raw.trim().replace(/\s+/g, ' ').slice(0, 28);
  return cleaned || 'Sürücü';
}

function sanitizePin(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().slice(0, 12);
}

function safeSend(ws, payload) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function serializePeer(peer) {
  return {
    id: peer.id,
    name: peer.name,
    isLeader: peer.isLeader,
    speaking: peer.speaking,
    muted: peer.muted,
    profile: peer.profile,
    aiOutgoing: peer.aiOutgoing,
    trackingActive: peer.trackingActive,
    lastGps: peer.lastGps,
    joinedAt: peer.joinedAt
  };
}

function broadcastRoom(room, payload, excludeId = null) {
  const msg = JSON.stringify(payload);
  for (const [peerId, peer] of room.peers.entries()) {
    if (peerId === excludeId) continue;
    if (peer.ws.readyState === WebSocket.OPEN) {
      peer.ws.send(msg);
    }
  }
}

function removePeerFromRoom(peerId, roomCode, reason = 'left') {
  const room = rooms.get(roomCode);
  if (!room) return;
  const peer = room.peers.get(peerId);
  if (!peer) return;

  room.peers.delete(peerId);

  if (room.peers.size === 0) {
    rooms.delete(roomCode);
    return;
  }

  let newLeaderId = null;
  if (room.leaderId === peerId) {
    // Transfer leadership to the earliest joined remaining rider
    const nextLeader = [...room.peers.values()].sort((a, b) => a.joinedAt - b.joinedAt)[0];
    if (nextLeader) {
      nextLeader.isLeader = true;
      room.leaderId = nextLeader.id;
      newLeaderId = nextLeader.id;
    }
  }

  broadcastRoom(room, {
    type: 'peer-left',
    peerId,
    reason,
    newLeaderId
  });
}

// REST Endpoints
app.get('/api/health', (_req, res) => {
  let totalPeers = 0;
  for (const room of rooms.values()) totalPeers += room.peers.size;
  res.json({
    ok: true,
    version: '2.0.0',
    rooms: rooms.size,
    peers: totalPeers,
    uptimeSec: Math.floor(process.uptime())
  });
});

app.get('/api/room/:code', (req, res) => {
  const code = normalizeRoomCode(req.params.code);
  if (!code) {
    return res.status(400).json({ exists: false, error: 'Geçersiz kanal kodu' });
  }
  const room = rooms.get(code);
  if (!room) {
    return res.json({ exists: false, code, peerCount: 0, requiresPin: false });
  }
  const leader = room.peers.get(room.leaderId);
  return res.json({
    exists: true,
    code: room.code,
    peerCount: room.peers.size,
    maxPeers: MAX_ROOM_SIZE,
    requiresPin: Boolean(room.pin),
    leaderName: leader ? leader.name : null
  });
});

app.get('/api/ice-config', (_req, res) => {
  const iceServers = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' }
  ];

  if (process.env.TURN_URL) {
    const turnEntry = { urls: process.env.TURN_URL };
    if (process.env.TURN_USER) turnEntry.username = process.env.TURN_USER;
    if (process.env.TURN_PASS) turnEntry.credential = process.env.TURN_PASS;
    iceServers.push(turnEntry);
  }

  res.json({ iceServers });
});

// Fallback to index.html for clean invite URLs like /kanal/438.250
app.get('/kanal/:code', (_req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws) => {
  const clientId = crypto.randomUUID().slice(0, 12);
  let currentRoomCode = null;
  ws.isAlive = true;

  ws.on('pong', () => {
    ws.isAlive = true;
  });

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (!msg || typeof msg.type !== 'string') return;

    switch (msg.type) {
      case 'join': {
        const code = normalizeRoomCode(msg.roomCode);
        const name = sanitizeName(msg.name);
        const pin = sanitizePin(msg.pin || '');
        const profile = typeof msg.profile === 'string' ? msg.profile : 'standard';

        if (!code) {
          return safeSend(ws, {
            type: 'error',
            code: 'INVALID_ROOM',
            message: 'Geçerli bir frekans veya kanal kodu girin.'
          });
        }

        // Leave previous room if any
        if (currentRoomCode) {
          removePeerFromRoom(clientId, currentRoomCode, 'switched');
          currentRoomCode = null;
        }

        let room = rooms.get(code);
        let isLeader = false;

        if (!room) {
          room = {
            code,
            pin,
            createdAt: Date.now(),
            leaderId: clientId,
            peers: new Map()
          };
          rooms.set(code, room);
          isLeader = true;
        } else {
          if (room.peers.size >= MAX_ROOM_SIZE) {
            return safeSend(ws, {
              type: 'error',
              code: 'ROOM_FULL',
              message: `Bu kanal dolu (en fazla ${MAX_ROOM_SIZE} sürücü).`
            });
          }
          if (room.pin && room.pin !== pin) {
            return safeSend(ws, {
              type: 'error',
              code: 'WRONG_PIN',
              message: 'Kanal şifresi hatalı. Lütfen şifreyi kontrol edin.'
            });
          }
        }

        const peer = {
          id: clientId,
          ws,
          name,
          isLeader,
          speaking: false,
          muted: Boolean(msg.muted),
          profile,
          aiOutgoing: msg.aiOutgoing !== false,
          trackingActive: msg.trackingActive !== false,
          lastGps: null,
          joinedAt: Date.now()
        };

        const existingPeers = [...room.peers.values()].map(serializePeer);
        room.peers.set(clientId, peer);
        currentRoomCode = code;

        safeSend(ws, {
          type: 'room-joined',
          selfId: clientId,
          roomCode: code,
          requiresPin: Boolean(room.pin),
          isLeader,
          leaderId: room.leaderId,
          peers: existingPeers
        });

        broadcastRoom(
          room,
          {
            type: 'peer-joined',
            leaderId: room.leaderId,
            peer: serializePeer(peer)
          },
          clientId
        );
        break;
      }

      case 'leave': {
        if (currentRoomCode) {
          removePeerFromRoom(clientId, currentRoomCode, 'left');
          currentRoomCode = null;
        }
        break;
      }

      case 'peer-state': {
        if (!currentRoomCode) return;
        const room = rooms.get(currentRoomCode);
        if (!room) return;
        const peer = room.peers.get(clientId);
        if (!peer) return;

        if (typeof msg.speaking === 'boolean') peer.speaking = msg.speaking;
        if (typeof msg.muted === 'boolean') peer.muted = msg.muted;
        if (typeof msg.profile === 'string') peer.profile = msg.profile;
        if (typeof msg.aiOutgoing === 'boolean') peer.aiOutgoing = msg.aiOutgoing;

        broadcastRoom(
          room,
          {
            type: 'peer-state',
            peerId: clientId,
            speaking: peer.speaking,
            muted: peer.muted,
            profile: peer.profile,
            aiOutgoing: peer.aiOutgoing
          },
          clientId
        );
        break;
      }

      case 'convoy-gps': {
        if (!currentRoomCode) return;
        const room = rooms.get(currentRoomCode);
        if (!room) return;
        const peer = room.peers.get(clientId);
        if (!peer || typeof msg.lat !== 'number' || typeof msg.lon !== 'number') return;

        const gpsPacket = {
          type: 'convoy-gps',
          peerId: clientId,
          name: peer.name,
          lat: msg.lat,
          lon: msg.lon,
          accuracy: typeof msg.accuracy === 'number' ? msg.accuracy : 12,
          speed: typeof msg.speed === 'number' ? msg.speed : null,
          heading: typeof msg.heading === 'number' ? msg.heading : null,
          ts: typeof msg.ts === 'number' ? msg.ts : Date.now()
        };
        peer.lastGps = gpsPacket;
        peer.trackingActive = true;

        broadcastRoom(room, gpsPacket, clientId);
        break;
      }

      case 'convoy-tracking': {
        if (!currentRoomCode) return;
        const room = rooms.get(currentRoomCode);
        if (!room) return;
        const peer = room.peers.get(clientId);
        if (!peer) return;

        peer.trackingActive = Boolean(msg.trackingActive);
        if (!peer.trackingActive) peer.lastGps = null;

        broadcastRoom(
          room,
          {
            type: 'convoy-tracking',
            peerId: clientId,
            trackingActive: peer.trackingActive
          },
          clientId
        );
        break;
      }

      case 'leader-changed': {
        if (!currentRoomCode || !msg.leaderId) return;
        const room = rooms.get(currentRoomCode);
        if (!room || room.leaderId !== clientId) return;
        const target = room.peers.get(msg.leaderId);
        if (!target) return;

        for (const p of room.peers.values()) {
          p.isLeader = p.id === target.id;
        }
        room.leaderId = target.id;

        broadcastRoom(room, {
          type: 'leader-changed',
          leaderId: target.id,
          leaderName: target.name
        });
        break;
      }

      case 'webrtc-offer':
      case 'webrtc-answer':
      case 'webrtc-ice': {
        if (!currentRoomCode || !msg.targetId) return;
        const room = rooms.get(currentRoomCode);
        if (!room) return;
        const target = room.peers.get(msg.targetId);
        if (!target) return;

        safeSend(target.ws, {
          type: msg.type,
          fromId: clientId,
          payload: msg.payload
        });
        break;
      }

      case 'leader-mute': {
        if (!currentRoomCode || !msg.targetId) return;
        const room = rooms.get(currentRoomCode);
        if (!room || room.leaderId !== clientId) return;
        const target = room.peers.get(msg.targetId);
        if (!target) return;
        safeSend(target.ws, {
          type: 'force-mute',
          byLeader: room.peers.get(clientId)?.name || 'Sürüş Lideri'
        });
        break;
      }

      case 'leader-kick': {
        if (!currentRoomCode || !msg.targetId || msg.targetId === clientId) return;
        const room = rooms.get(currentRoomCode);
        if (!room || room.leaderId !== clientId) return;
        const target = room.peers.get(msg.targetId);
        if (!target) return;
        safeSend(target.ws, {
          type: 'kicked',
          message: 'Sürüş lideri tarafından kanaldan çıkarıldınız.'
        });
        removePeerFromRoom(msg.targetId, currentRoomCode, 'kicked');
        break;
      }

      case 'ping': {
        safeSend(ws, { type: 'pong', ts: msg.ts || Date.now() });
        break;
      }

      default:
        break;
    }
  });

  ws.on('close', () => {
    if (currentRoomCode) {
      removePeerFromRoom(clientId, currentRoomCode, 'disconnected');
      currentRoomCode = null;
    }
  });

  ws.on('error', () => {
    if (currentRoomCode) {
      removePeerFromRoom(clientId, currentRoomCode, 'error');
      currentRoomCode = null;
    }
  });
});

// Heartbeat to prune stale mobile connections cleanly
const heartbeatInterval = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 20000);
heartbeatInterval.unref();

wss.on('close', () => {
  clearInterval(heartbeatInterval);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[MotoSes] Server listening on http://0.0.0.0:${PORT}`);
});

module.exports = { app, server, wss, rooms };
