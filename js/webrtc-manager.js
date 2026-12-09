/**
 * MotoSes Mesh WebRTC & Dual-Mode Signaling Manager
 * - Auto-selects native Node.js WebSocket (/ws) OR Serverless MQTT-WSS (for GitHub Pages / static HTTPS)
 * - Perfect Negotiation pattern (zero offer glare when riders join concurrently)
 * - Opus voice SDP tuning: usedtx=0 (no word chopping), useinbandfec=1, stereo=0, maxaveragebitrate=36000
 * - Automatic reconnection & WebRTC ICE restart for tunnels / cellular drops
 */

import { MotoMqttSignaling } from './mqtt-signaling.js';

function optimizeOpusSdp(sdp) {
  if (!sdp || typeof sdp !== 'string') return sdp;
  const lines = sdp.split('\r\n');
  let opusPayload = null;

  for (const line of lines) {
    const match = line.match(/^a=rtpmap:(\d+)\s+opus\/48000/i);
    if (match) {
      opusPayload = match[1];
      break;
    }
  }
  if (!opusPayload) return sdp;

  const targetParams = {
    minptime: '20',
    useinbandfec: '1',
    usedtx: '0',
    stereo: '0',
    'sprop-stereo': '0',
    maxaveragebitrate: '36000',
    maxplaybackrate: '48000',
    cbr: '0'
  };

  let fmtpFound = false;
  const out = lines.map((line) => {
    const fmtpPrefix = `a=fmtp:${opusPayload} `;
    if (line.startsWith(fmtpPrefix)) {
      fmtpFound = true;
      const existing = line.slice(fmtpPrefix.length).split(';').map((s) => s.trim()).filter(Boolean);
      const map = new Map();
      for (const kv of existing) {
        const [k, v] = kv.split('=');
        if (k) map.set(k.trim(), v !== undefined ? v.trim() : '');
      }
      for (const [k, v] of Object.entries(targetParams)) {
        map.set(k, v);
      }
      const merged = [...map.entries()].map(([k, v]) => (v !== '' ? `${k}=${v}` : k)).join(';');
      return `${fmtpPrefix}${merged}`;
    }
    return line;
  });

  if (!fmtpFound) {
    const merged = Object.entries(targetParams).map(([k, v]) => `${k}=${v}`).join(';');
    const rtpmapIdx = out.findIndex((l) => l.startsWith(`a=rtpmap:${opusPayload} `));
    if (rtpmapIdx >= 0) {
      out.splice(rtpmapIdx + 1, 0, `a=fmtp:${opusPayload} ${merged}`);
    }
  }

  return out.join('\r\n');
}

export class MotoWebRTCManager {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;

    this.transportMode = 'auto'; // 'ws' | 'mqtt'
    this.ws = null;
    this.mqtt = null;

    this.iceServers = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun.cloudflare.com:3478' }
    ];

    this.selfId = null;
    this.roomCode = null;
    this.joinParams = null;
    this.localStream = null;
    this.intentionalLeave = false;

    this.reconnectAttempts = 0;
    this.reconnectTimer = null;
    this.pingTimer = null;

    // peerId -> { pc, polite, makingOffer, ignoreOffer, iceRestartTimer, remoteStream, info }
    this.peers = new Map();
  }

  async detectBackendAndIceConfig() {
    const qs = new URLSearchParams(location.search);
    if (qs.get('signal') === 'mqtt') {
      this.transportMode = 'mqtt';
      return;
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1800);
      const res = await fetch('./api/ice-config', { signal: controller.signal });
      clearTimeout(timer);

      const contentType = res.headers.get('content-type') || '';
      if (res.ok && contentType.includes('application/json')) {
        const data = await res.json();
        if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
          this.iceServers = data.iceServers;
          this.transportMode = 'ws';
          return;
        }
      }
    } catch {
      // Static HTTPS host (GitHub Pages / Netlify / Cloudflare Pages) -> use Serverless MQTT-WSS
    }

    this.transportMode = 'mqtt';
  }

  setLocalStream(stream) {
    this.localStream = stream;
    const audioTrack = stream ? stream.getAudioTracks()[0] : null;
    if (!audioTrack) return;

    for (const peer of this.peers.values()) {
      const sender = peer.pc.getSenders().find((s) => s.track && s.track.kind === 'audio');
      if (sender) {
        sender.replaceTrack(audioTrack).catch(() => {});
      }
    }
  }

  async connectAndJoin({ roomCode, name, pin, profile, aiOutgoing, muted, trackingActive, localStream }) {
    this.intentionalLeave = false;
    this.joinParams = {
      roomCode,
      name,
      pin,
      profile,
      aiOutgoing,
      muted,
      trackingActive: trackingActive !== false
    };
    this.localStream = localStream;

    await this.detectBackendAndIceConfig();
    if (this.transportMode === 'ws') {
      this._openSocket();
    } else {
      await this._openMqtt();
    }
  }

  async _openMqtt() {
    this._clearTimers();
    if (this.mqtt) {
      this.mqtt.close();
      this.mqtt = null;
    }

    this._emitStatus('connecting', 'Bağlanıyor...');
    this.mqtt = new MotoMqttSignaling((msg) => {
      if (msg.type === 'transport-reconnecting') {
        this._closeAllPeers();
        this._emitStatus('reconnecting', 'Bağlantı yenileniyor...');
        return;
      }
      if (msg.type === 'leader-sync') {
        if (this.callbacks.onLeaderSync) {
          this.callbacks.onLeaderSync(msg.leaderId, msg.leaderName);
        }
        return;
      }
      if (msg.type === 'request-gps-sync') {
        if (this.callbacks.onRequestGpsSync) {
          this.callbacks.onRequestGpsSync(msg.targetId);
        }
        return;
      }
      this._handleSignal(msg);
    });

    await this.mqtt.connect({
      roomCode: this.joinParams.roomCode,
      name: this.joinParams.name,
      pin: this.joinParams.pin || '',
      profile: this.joinParams.profile || 'standard',
      aiOutgoing: this.joinParams.aiOutgoing !== false,
      muted: Boolean(this.joinParams.muted),
      trackingActive: this.joinParams.trackingActive !== false
    });
  }

  _openSocket() {
    this._clearTimers();
    if (this.ws) {
      try { this.ws.close(); } catch {}
      this.ws = null;
    }

    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${location.host}/ws`;
    this._emitStatus('connecting', this.reconnectAttempts > 0 ? 'Yeniden bağlanıyor...' : 'Bağlanıyor...');

    const ws = new WebSocket(wsUrl);
    this.ws = ws;

    ws.onopen = () => {
      this.reconnectAttempts = 0;
      this._sendWs({
        type: 'join',
        roomCode: this.joinParams.roomCode,
        name: this.joinParams.name,
        pin: this.joinParams.pin || '',
        profile: this.joinParams.profile || 'standard',
        aiOutgoing: this.joinParams.aiOutgoing !== false,
        muted: Boolean(this.joinParams.muted),
        trackingActive: this.joinParams.trackingActive !== false
      });

      this.pingTimer = setInterval(() => {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          this._sendWs({ type: 'ping', ts: Date.now() });
        }
      }, 15000);
    };

    ws.onmessage = (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      this._handleSignal(msg);
    };

    ws.onclose = () => {
      this._clearTimers();
      this._closeAllPeers();
      if (!this.intentionalLeave && this.joinParams) {
        this.reconnectAttempts++;
        const delay = Math.min(8000, 1000 * Math.pow(1.6, this.reconnectAttempts - 1));
        this._emitStatus('reconnecting', 'Bağlantı koptu, yeniden bağlanılıyor...');
        this.reconnectTimer = setTimeout(() => {
          if (!this.intentionalLeave) this._openSocket();
        }, delay);
      }
    };

    ws.onerror = () => {
      // onclose handles reconnect
    };
  }

  _handleSignal(msg) {
    switch (msg.type) {
      case 'error': {
        this.intentionalLeave = true;
        if (this.callbacks.onError) {
          this.callbacks.onError(msg.code, msg.message);
        }
        this.leave();
        break;
      }

      case 'room-joined': {
        this.selfId = msg.selfId;
        this.roomCode = msg.roomCode;
        this._emitStatus('connected', 'Bağlı');
        if (this.callbacks.onRoomJoined) {
          this.callbacks.onRoomJoined(msg);
        }
        for (const peerInfo of msg.peers || []) {
          this._ensurePeerConnection(peerInfo);
        }
        break;
      }

      case 'peer-joined': {
        if (msg.peer && msg.peer.id !== this.selfId) {
          if (this.callbacks.onPeerJoined) this.callbacks.onPeerJoined(msg.peer, msg.leaderId);
          this._ensurePeerConnection(msg.peer);
          if (this.callbacks.onRequestGpsSync) this.callbacks.onRequestGpsSync(msg.peer.id);
        }
        break;
      }

      case 'peer-left': {
        this._closePeer(msg.peerId);
        if (this.callbacks.onPeerLeft) {
          this.callbacks.onPeerLeft(msg.peerId, msg.newLeaderId, msg.reason);
        }
        break;
      }

      case 'peer-state': {
        const peer = this.peers.get(msg.peerId);
        if (peer && peer.info) {
          peer.info.speaking = msg.speaking;
          peer.info.muted = msg.muted;
          peer.info.profile = msg.profile;
          peer.info.aiOutgoing = msg.aiOutgoing;
        }
        if (this.callbacks.onPeerState) this.callbacks.onPeerState(msg);
        break;
      }

      case 'convoy-gps': {
        if (msg.peerId && msg.peerId !== this.selfId) {
          if (this.callbacks.onPeerGps) this.callbacks.onPeerGps(msg);
        }
        break;
      }

      case 'convoy-tracking': {
        if (msg.peerId && msg.peerId !== this.selfId) {
          if (this.callbacks.onPeerTracking) {
            this.callbacks.onPeerTracking(msg.peerId, Boolean(msg.trackingActive));
          }
        }
        break;
      }

      case 'leader-changed': {
        if (msg.leaderId && this.callbacks.onLeaderSync) {
          this.callbacks.onLeaderSync(msg.leaderId, msg.leaderName);
        }
        break;
      }

      case 'force-mute': {
        if (this.callbacks.onForceMute) this.callbacks.onForceMute(msg.byLeader);
        break;
      }

      case 'kicked': {
        this.intentionalLeave = true;
        if (this.callbacks.onKicked) this.callbacks.onKicked(msg.message);
        this.leave();
        break;
      }

      case 'webrtc-offer':
      case 'webrtc-answer': {
        this._handleDescription(msg.fromId, msg.payload);
        break;
      }

      case 'webrtc-ice': {
        this._handleIce(msg.fromId, msg.payload);
        break;
      }

      case 'pong': {
        if (msg.ts && this.callbacks.onLatency) {
          this.callbacks.onLatency(Math.max(1, Date.now() - msg.ts));
        }
        break;
      }

      default:
        break;
    }
  }

  _sendPeerSignal(targetId, type, payload) {
    if (this.transportMode === 'mqtt' && this.mqtt) {
      this.mqtt.sendToPeer(targetId, { type, payload });
    } else {
      this._sendWs({ type, targetId, payload });
    }
  }

  _ensurePeerConnection(peerInfo) {
    const peerId = peerInfo.id;
    if (this.peers.has(peerId)) return this.peers.get(peerId);

    const pc = new RTCPeerConnection({
      iceServers: this.iceServers,
      iceCandidatePoolSize: 4
    });

    // Deterministic Perfect Negotiation role: lower ID is polite
    const polite = String(this.selfId) < String(peerId);

    const peerRecord = {
      pc,
      polite,
      makingOffer: false,
      ignoreOffer: false,
      iceRestartTimer: null,
      info: peerInfo,
      remoteStream: null
    };
    this.peers.set(peerId, peerRecord);

    if (this.localStream) {
      for (const track of this.localStream.getAudioTracks()) {
        pc.addTrack(track, this.localStream);
      }
    }

    pc.onnegotiationneeded = async () => {
      try {
        peerRecord.makingOffer = true;
        const offer = await pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: false });
        offer.sdp = optimizeOpusSdp(offer.sdp);
        await pc.setLocalDescription(offer);
        this._sendPeerSignal(peerId, 'webrtc-offer', pc.localDescription);
      } catch (err) {
        console.warn('[WebRTC] negotiation error with', peerId, err);
      } finally {
        peerRecord.makingOffer = false;
      }
    };

    pc.onicecandidate = ({ candidate }) => {
      if (candidate) {
        this._sendPeerSignal(peerId, 'webrtc-ice', candidate);
      }
    };

    pc.ontrack = (event) => {
      try {
        if (event.receiver && 'playoutDelayHint' in event.receiver) {
          event.receiver.playoutDelayHint = 0.06;
        }
      } catch {
        // Not supported on all browsers
      }
      const stream = (event.streams && event.streams[0]) || new MediaStream([event.track]);
      if (peerRecord.remoteStream !== stream) {
        peerRecord.remoteStream = stream;
        if (this.callbacks.onRemoteStream) {
          this.callbacks.onRemoteStream(peerId, stream);
        }
      }
    };

    pc.oniceconnectionstatechange = () => {
      const state = pc.iceConnectionState;
      if (this.callbacks.onPeerConnectionState) {
        this.callbacks.onPeerConnectionState(peerId, state);
      }

      if (peerRecord.iceRestartTimer) {
        clearTimeout(peerRecord.iceRestartTimer);
        peerRecord.iceRestartTimer = null;
      }

      if (state === 'failed') {
        if (!peerRecord.polite) {
          try { pc.restartIce(); } catch {}
        }
      } else if (state === 'disconnected') {
        peerRecord.iceRestartTimer = setTimeout(() => {
          if (pc.iceConnectionState === 'disconnected' && !peerRecord.polite) {
            try { pc.restartIce(); } catch {}
          }
        }, 4000);
      }
    };

    return peerRecord;
  }

  async _handleDescription(fromId, description) {
    let peer = this.peers.get(fromId);
    if (!peer) {
      peer = this._ensurePeerConnection({ id: fromId, name: 'Sürücü' });
    }
    const { pc } = peer;

    try {
      const offerCollision =
        description.type === 'offer' && (peer.makingOffer || pc.signalingState !== 'stable');

      peer.ignoreOffer = !peer.polite && offerCollision;
      if (peer.ignoreOffer) return;

      if (offerCollision) {
        await Promise.all([
          pc.setLocalDescription({ type: 'rollback' }),
          pc.setRemoteDescription(description)
        ]);
      } else {
        await pc.setRemoteDescription(description);
      }

      if (description.type === 'offer') {
        const answer = await pc.createAnswer();
        answer.sdp = optimizeOpusSdp(answer.sdp);
        await pc.setLocalDescription(answer);
        this._sendPeerSignal(fromId, 'webrtc-answer', pc.localDescription);
      }
    } catch (err) {
      console.warn('[WebRTC] handleDescription error from', fromId, err);
    }
  }

  async _handleIce(fromId, candidate) {
    const peer = this.peers.get(fromId);
    if (!peer) return;
    try {
      await peer.pc.addIceCandidate(candidate);
    } catch (err) {
      if (!peer.ignoreOffer) {
        console.warn('[WebRTC] ICE candidate error:', err);
      }
    }
  }

  sendPeerState(state) {
    if (this.joinParams) {
      if (typeof state.muted === 'boolean') this.joinParams.muted = state.muted;
      if (typeof state.profile === 'string') this.joinParams.profile = state.profile;
      if (typeof state.aiOutgoing === 'boolean') this.joinParams.aiOutgoing = state.aiOutgoing;
    }
    if (this.transportMode === 'mqtt' && this.mqtt) {
      this.mqtt.sendPeerState(state);
    } else {
      this._sendWs({ type: 'peer-state', ...state });
    }
  }

  sendConvoyGps(sample) {
    if (!sample || typeof sample.lat !== 'number' || typeof sample.lon !== 'number') return;
    if (this.joinParams) this.joinParams.trackingActive = true;
    if (this.transportMode === 'mqtt' && this.mqtt) {
      this.mqtt.sendConvoyGps(sample);
    } else {
      this._sendWs({
        type: 'convoy-gps',
        lat: Number(sample.lat.toFixed(7)),
        lon: Number(sample.lon.toFixed(7)),
        accuracy: Math.round(sample.accuracy || 10),
        speed: typeof sample.speedMps === 'number' ? Number(sample.speedMps.toFixed(2)) : null,
        heading: typeof sample.headingDeg === 'number' ? Math.round(sample.headingDeg) : null,
        ts: sample.ts || Date.now()
      });
    }
  }

  sendConvoyTracking(trackingActive) {
    const active = Boolean(trackingActive);
    if (this.joinParams) this.joinParams.trackingActive = active;
    if (this.transportMode === 'mqtt' && this.mqtt) {
      this.mqtt.sendConvoyTracking(active);
    } else {
      this._sendWs({ type: 'convoy-tracking', trackingActive: active });
    }
  }

  assignLeader(targetId, leaderName = '') {
    if (this.transportMode === 'mqtt' && this.mqtt) {
      this.mqtt.assignLeader(targetId, leaderName);
    } else {
      this._sendWs({ type: 'leader-changed', leaderId: targetId, leaderName });
    }
  }

  leaderMutePeer(targetId) {
    if (this.transportMode === 'mqtt' && this.mqtt) {
      this.mqtt.leaderMutePeer(targetId);
    } else {
      this._sendWs({ type: 'leader-mute', targetId });
    }
  }

  leaderKickPeer(targetId) {
    if (this.transportMode === 'mqtt' && this.mqtt) {
      this.mqtt.leaderKickPeer(targetId);
    } else {
      this._sendWs({ type: 'leader-kick', targetId });
    }
  }

  leave() {
    this.intentionalLeave = true;
    this._clearTimers();
    if (this.mqtt) {
      this.mqtt.close();
      this.mqtt = null;
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this._sendWs({ type: 'leave' });
    }
    this._closeAllPeers();
    if (this.ws) {
      try { this.ws.close(); } catch {}
      this.ws = null;
    }
    this.selfId = null;
    this.roomCode = null;
    this.joinParams = null;
    this._emitStatus('disconnected', 'Bağlantı kesildi');
  }

  _closePeer(peerId) {
    const peer = this.peers.get(peerId);
    if (!peer) return;
    if (peer.iceRestartTimer) clearTimeout(peer.iceRestartTimer);
    try { peer.pc.close(); } catch {}
    this.peers.delete(peerId);
  }

  _closeAllPeers() {
    for (const peerId of [...this.peers.keys()]) {
      this._closePeer(peerId);
    }
  }

  _clearTimers() {
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
    if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null; }
  }

  _sendWs(obj) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(obj));
    }
  }

  _emitStatus(state, label) {
    if (this.callbacks.onConnectionStatus) {
      this.callbacks.onConnectionStatus(state, label);
    }
  }
}
