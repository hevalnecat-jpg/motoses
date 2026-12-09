/**
 * MotoSes Bi-Directional AI Audio Engine
 * - Outgoing Chain: Mic -> Wind Highpass -> Hiss Lowpass -> Vocal EQ -> RNNoise v0.2 + Neural VAD Gate -> Limiter -> WebRTC
 * - Incoming Chain (Per Rider): Remote Stream -> Rumble HP -> Vocal EQ -> RNNoise (auto: only if sender has no AI, never gated) -> Leveller -> Gain -> Master
 * - Audio Test Lab: Parallel Raw vs AI-Filtered recording & live monitor with optional 90 km/h Wind + Engine simulator
 */

export const HELMET_PROFILES = {
  aggressive: {
    id: 'aggressive',
    label: 'Agresif (Rüzgârlı / Açık Kask)',
    shortLabel: 'Rüzgârlı',
    desc: 'Açık kask, yüksek hız veya gürültülü mikrofon için en güçlü filtre.',
    highpassHz: 150,
    lowpassHz: 5800,
    presenceHz: 2400,
    presenceGainDb: 3.0,
    vadThreshold: 0.6,
    rmsFloor: 0.004,
    holdFrames: 50,
    softFloor: 0.008
  },
  standard: {
    id: 'standard',
    label: 'Standart Kask (Dengeli)',
    shortLabel: 'Dengeli',
    desc: 'Çoğu kapalı kask ve Bluetooth interkom için en dengeli ayar.',
    highpassHz: 110,
    lowpassHz: 7200,
    presenceHz: 2500,
    presenceGainDb: 2.5,
    vadThreshold: 0.48,
    rmsFloor: 0.0022,
    holdFrames: 55,
    softFloor: 0.018
  },
  pro: {
    id: 'pro',
    label: 'Kaliteli İnterkom (Cardo / Sena)',
    shortLabel: 'Doğal HD',
    desc: 'Donanım filtreli kaliteli interkomlar için geniş ve doğal insan sesi.',
    highpassHz: 85,
    lowpassHz: 8500,
    presenceHz: 2600,
    presenceGainDb: 1.5,
    vadThreshold: 0.38,
    rmsFloor: 0.0014,
    holdFrames: 62,
    softFloor: 0.028
  }
};

export class MotoAudioEngine {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;

    this.ctx = null;
    this.wasmBytes = null;
    this.workletLoaded = false;

    // Settings
    this.profileId = 'standard';
    this.mode = 'vox'; // 'vox' | 'ptt' | 'tap'
    this.aiOutgoing = true;
    this.aiIncomingGlobal = false; // Auto: only cleans if sender AI is off; user can force ON per-peer or globally
    this.gateEnabled = true;
    this.muted = false;
    this.rogerBeep = true;
    this.vadOverride = null; // null = use profile default
    this.selectedDeviceId = '';

    // Outgoing nodes
    this.rawMicStream = null;
    this.micSource = null;
    this.outInputMix = null;
    this.outHighpass = null;
    this.outLowpass = null;
    this.outPresence = null;
    this.outWorklet = null;
    this.outCompressor = null;
    this.outDest = null;

    // Master output
    this.masterGain = null;

    // Incoming per-peer chains: peerId -> { audioEl, source, highpass, lowpass, presence, worklet, compressor, gain, volume, muted, aiEnabled }
    this.peers = new Map();

    // Test Lab state
    this.simNoiseActive = false;
    this.simNoiseNodes = null;
    this.liveMonitorGain = null;
    this.liveMonitorRawGain = null;
    this.liveMonitorMode = 'off'; // 'off' | 'ai' | 'raw'
    this.labRecording = false;
    this.rawRecorder = null;
    this.aiRecorder = null;
    this.rawRecordingUrl = null;
    this.aiRecordingUrl = null;
    this.rawMixDest = null;
  }

  async preloadWasm() {
    if (this.wasmBytes) return this.wasmBytes;
    const wasmUrl = new URL('../assets/rnnoise-v2.wasm', import.meta.url);
    const res = await fetch(wasmUrl);
    if (!res.ok) throw new Error('RNNoise AI modeli yüklenemedi (HTTP ' + res.status + ')');
    const buf = await res.arrayBuffer();
    this.wasmBytes = new Uint8Array(buf);
    return this.wasmBytes;
  }

  async ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx({
        sampleRate: 48000,
        latencyHint: 'interactive'
      });
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 1.0;
      this.masterGain.connect(this.ctx.destination);
    }

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    await this.preloadWasm();

    if (!this.workletLoaded) {
      const workletUrl = new URL('./rnnoise-worklet.js', import.meta.url);
      await this.ctx.audioWorklet.addModule(workletUrl);
      this.workletLoaded = true;
    }

    return this.ctx;
  }

  async listAudioInputs() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return [];
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices
      .filter((d) => d.kind === 'audioinput')
      .map((d, idx) => ({
        deviceId: d.deviceId,
        label: d.label || `Mikrofon / İnterkom ${idx + 1}`
      }));
  }

  async startMicrophone(deviceId = this.selectedDeviceId) {
    await this.ensureContext();

    // Stop previous raw stream if switching devices
    if (this.rawMicStream) {
      for (const track of this.rawMicStream.getTracks()) track.stop();
      this.rawMicStream = null;
    }
    if (this.micSource) {
      try { this.micSource.disconnect(); } catch {}
      this.micSource = null;
    }

    const constraints = {
      audio: {
        ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
        channelCount: { ideal: 1 },
        sampleRate: { ideal: 48000 },
        echoCancellation: true, // needed when audio plays from phone speaker
        autoGainControl: true, // levels quiet helmet mics before the AI stage
        noiseSuppression: false, // RNNoise v0.2 does this far better; double NS chops words
        latency: { ideal: 0.01 }
      },
      video: false
    };

    try {
      this.rawMicStream = await navigator.mediaDevices.getUserMedia(constraints);
    } catch {
      // Fallback for Bluetooth HFP devices that reject strict constraints
      this.rawMicStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    }

    this.selectedDeviceId = deviceId || '';
    this.micSource = this.ctx.createMediaStreamSource(this.rawMicStream);

    if (!this.outWorklet) {
      await this._buildOutgoingChain();
    }

    this.micSource.connect(this.outInputMix);
    return this.outDest.stream;
  }

  async _buildOutgoingChain() {
    const profile = HELMET_PROFILES[this.profileId] || HELMET_PROFILES.standard;

    // Input mixing node (combines mic + optional lab simulator wind/engine noise)
    this.outInputMix = this.ctx.createGain();
    this.outInputMix.gain.value = 1.0;

    // Raw tap destination for A/B comparison recording in the Test Lab
    this.rawMixDest = this.ctx.createMediaStreamDestination();
    this.outInputMix.connect(this.rawMixDest);

    // 1. High-pass filter (strips deep wind buffeting & exhaust rumble)
    this.outHighpass = this.ctx.createBiquadFilter();
    this.outHighpass.type = 'highpass';
    this.outHighpass.frequency.value = this.aiOutgoing ? profile.highpassHz : 40;
    this.outHighpass.Q.value = 0.75;

    // 2. Low-pass filter (cuts high-frequency wind hiss & tire whine)
    this.outLowpass = this.ctx.createBiquadFilter();
    this.outLowpass.type = 'lowpass';
    this.outLowpass.frequency.value = this.aiOutgoing ? profile.lowpassHz : 18000;
    this.outLowpass.Q.value = 0.7;

    // 3. Vocal presence EQ (enhances speech consonants inside helmet speakers)
    this.outPresence = this.ctx.createBiquadFilter();
    this.outPresence.type = 'peaking';
    this.outPresence.frequency.value = profile.presenceHz;
    this.outPresence.Q.value = 1.1;
    this.outPresence.gain.value = this.aiOutgoing ? profile.presenceGainDb : 0;

    // 4. RNNoise v0.2 WASM AudioWorklet + Hybrid Neural VAD Smart Gate
    this.outWorklet = new AudioWorkletNode(this.ctx, 'motoses-rnnoise-processor', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      processorOptions: {
        role: 'outgoing',
        wasmBytes: this.wasmBytes,
        aiEnabled: this.aiOutgoing,
        gateEnabled: this.gateEnabled,
        mode: this.mode,
        muted: this.muted,
        vadThreshold: this.vadOverride ?? profile.vadThreshold,
        rmsFloor: profile.rmsFloor,
        holdFrames: profile.holdFrames,
        softFloor: profile.softFloor
      }
    });

    this.outWorklet.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg) return;
      if (msg.type === 'telemetry' && this.callbacks.onOutgoingTelemetry) {
        this.callbacks.onOutgoingTelemetry(msg);
      } else if (msg.type === 'tx-state' && this.callbacks.onTxStateChange) {
        this.callbacks.onTxStateChange(msg.transmitting);
      } else if (msg.type === 'tap-auto-closed') {
        if (this.rogerBeep) this.playBeep('ptt-off');
        if (this.callbacks.onTapAutoClosed) this.callbacks.onTapAutoClosed();
      } else if (msg.type === 'ready' && this.callbacks.onWasmReady) {
        this.callbacks.onWasmReady(msg.sampleRate);
      } else if (msg.type === 'error') {
        console.error('[MotoAudioEngine] Outgoing worklet error:', msg.message);
      }
    };

    // 5. Voice Dynamics Compressor & Safety Limiter
    this.outCompressor = this.ctx.createDynamicsCompressor();
    // Gentle speech leveller: smooth (no pumping between words)
    this.outCompressor.threshold.value = -22;
    this.outCompressor.knee.value = 14;
    this.outCompressor.ratio.value = 3.2;
    this.outCompressor.attack.value = 0.004;
    this.outCompressor.release.value = 0.28;

    // 6. Processed output MediaStream for WebRTC
    this.outDest = this.ctx.createMediaStreamDestination();

    // Wire outgoing chain
    this.outInputMix.connect(this.outHighpass);
    this.outHighpass.connect(this.outLowpass);
    this.outLowpass.connect(this.outPresence);
    this.outPresence.connect(this.outWorklet);
    this.outWorklet.connect(this.outCompressor);
    this.outCompressor.connect(this.outDest);

    // Optional Test Lab live monitor paths (muted by default)
    this.liveMonitorGain = this.ctx.createGain();
    this.liveMonitorGain.gain.value = 0;
    this.outCompressor.connect(this.liveMonitorGain);
    this.liveMonitorGain.connect(this.masterGain);

    this.liveMonitorRawGain = this.ctx.createGain();
    this.liveMonitorRawGain.gain.value = 0;
    this.outInputMix.connect(this.liveMonitorRawGain);
    this.liveMonitorRawGain.connect(this.masterGain);
  }

  getOutgoingStream() {
    return this.outDest ? this.outDest.stream : null;
  }

  // --- Outgoing Settings Control ---

  setProfile(profileId) {
    const profile = HELMET_PROFILES[profileId];
    if (!profile) return;
    this.profileId = profileId;
    this.vadOverride = null;
    this._syncOutgoingDSP();
  }

  setAiOutgoing(enabled) {
    this.aiOutgoing = Boolean(enabled);
    this._syncOutgoingDSP();
  }

  setGateEnabled(enabled) {
    this.gateEnabled = Boolean(enabled);
    this._syncOutgoingDSP();
  }

  setVadThreshold(val) {
    this.vadOverride = Math.max(0.15, Math.min(0.92, Number(val)));
    this._syncOutgoingDSP();
  }

  setMode(mode) {
    this.mode = mode;
    if (this.outWorklet) {
      this.outWorklet.port.postMessage({ type: 'config', mode });
    }
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (this.outWorklet) {
      this.outWorklet.port.postMessage({ type: 'config', muted: this.muted });
    }
  }

  setPttPressed(pressed) {
    if (this.outWorklet) {
      this.outWorklet.port.postMessage({ type: 'ptt', pressed: Boolean(pressed) });
    }
    if (this.rogerBeep) {
      this.playBeep(pressed ? 'ptt-on' : 'ptt-off');
    }
  }

  setTapActive(active) {
    if (this.outWorklet) {
      this.outWorklet.port.postMessage({ type: 'tap', active: Boolean(active) });
    }
    if (this.rogerBeep) {
      this.playBeep(active ? 'ptt-on' : 'ptt-off');
    }
  }

  _syncOutgoingDSP() {
    const profile = HELMET_PROFILES[this.profileId] || HELMET_PROFILES.standard;
    const now = this.ctx ? this.ctx.currentTime : 0;

    if (this.outHighpass) {
      this.outHighpass.frequency.setTargetAtTime(this.aiOutgoing ? profile.highpassHz : 40, now, 0.02);
    }
    if (this.outLowpass) {
      this.outLowpass.frequency.setTargetAtTime(this.aiOutgoing ? profile.lowpassHz : 18000, now, 0.02);
    }
    if (this.outPresence) {
      this.outPresence.frequency.setTargetAtTime(profile.presenceHz, now, 0.02);
      this.outPresence.gain.setTargetAtTime(this.aiOutgoing ? profile.presenceGainDb : 0, now, 0.02);
    }
    if (this.outWorklet) {
      this.outWorklet.port.postMessage({
        type: 'config',
        aiEnabled: this.aiOutgoing,
        gateEnabled: this.gateEnabled,
        mode: this.mode,
        muted: this.muted,
        vadThreshold: this.vadOverride ?? profile.vadThreshold,
        rmsFloor: profile.rmsFloor,
        holdFrames: profile.holdFrames,
        softFloor: profile.softFloor
      });
    }
  }

  // --- Incoming Per-Peer AI Audio Cleaning ---

  async attachRemotePeer(peerId, remoteStream) {
    await this.ensureContext();
    this.detachRemotePeer(peerId);

    // Crucial Chromium/Android workaround: bind remote MediaStream to a muted <audio> element
    // so Web Audio MediaStreamAudioSourceNode receives active audio frames!
    const audioEl = document.createElement('audio');
    audioEl.srcObject = remoteStream;
    audioEl.muted = true;
    audioEl.playsInline = true;
    audioEl.autoplay = true;
    audioEl.style.display = 'none';
    document.body.appendChild(audioEl);
    audioEl.play().catch(() => {});

    const source = this.ctx.createMediaStreamSource(remoteStream);
    const rec = {
      audioEl,
      source,
      highpass: null,
      lowpass: null,
      presence: null,
      worklet: null,
      compressor: null,
      gain: null,
      volume: 1.0,
      muted: false,
      aiEnabled: this.aiIncomingGlobal,
      // Sender already ran RNNoise + gate on their phone (default for MotoSes users).
      // Running a 2nd RNNoise pass on clean Opus speech only adds artifacts, so we bypass it.
      senderClean: true
    };
    const aiOn = this._peerAiActive(rec);

    // Only rumble removal on incoming — keep full speech band for intelligibility
    const highpass = this.ctx.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = aiOn ? 110 : 70;
    highpass.Q.value = 0.7;

    const lowpass = this.ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = aiOn ? 7500 : 12000;
    lowpass.Q.value = 0.7;

    const presence = this.ctx.createBiquadFilter();
    presence.type = 'peaking';
    presence.frequency.value = 2500;
    presence.Q.value = 0.9;
    presence.gain.value = 2.0; // helmet speakers lose consonant clarity

    // Incoming cleaner: RNNoise only (never gates, never cuts words)
    const worklet = new AudioWorkletNode(this.ctx, 'motoses-rnnoise-processor', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      processorOptions: {
        role: 'incoming',
        wasmBytes: this.wasmBytes,
        aiEnabled: aiOn,
        gateEnabled: false
      }
    });

    worklet.port.onmessage = (event) => {
      const msg = event.data;
      if (msg && msg.type === 'telemetry' && this.callbacks.onPeerTelemetry) {
        this.callbacks.onPeerTelemetry(peerId, msg);
      }
    };

    const compressor = this.ctx.createDynamicsCompressor();
    compressor.threshold.value = -20;
    compressor.knee.value = 12;
    compressor.ratio.value = 3;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.3;

    const gain = this.ctx.createGain();
    gain.gain.value = 1.0;

    source.connect(highpass);
    highpass.connect(lowpass);
    lowpass.connect(presence);
    presence.connect(worklet);
    worklet.connect(compressor);
    compressor.connect(gain);
    gain.connect(this.masterGain);

    Object.assign(rec, { highpass, lowpass, presence, worklet, compressor, gain });
    this.peers.set(peerId, rec);
  }

  _peerAiActive(rec) {
    return Boolean(rec.aiEnabled || !rec.senderClean);
  }

  _applyPeerAi(rec) {
    const on = this._peerAiActive(rec);
    const now = this.ctx ? this.ctx.currentTime : 0;
    rec.highpass.frequency.setTargetAtTime(on ? 110 : 70, now, 0.02);
    rec.lowpass.frequency.setTargetAtTime(on ? 7500 : 12000, now, 0.02);
    rec.worklet.port.postMessage({ type: 'config', aiEnabled: on, gateEnabled: false });
  }

  /** Called when a rider reports whether their own outgoing AI filter is on. */
  setPeerSenderClean(peerId, clean) {
    const rec = this.peers.get(peerId);
    if (!rec) return;
    rec.senderClean = Boolean(clean);
    this._applyPeerAi(rec);
  }

  detachRemotePeer(peerId) {
    const rec = this.peers.get(peerId);
    if (!rec) return;
    try { rec.worklet.port.postMessage({ type: 'destroy' }); } catch {}
    try { rec.source.disconnect(); } catch {}
    try { rec.highpass.disconnect(); } catch {}
    try { rec.lowpass.disconnect(); } catch {}
    try { rec.presence.disconnect(); } catch {}
    try { rec.worklet.disconnect(); } catch {}
    try { rec.compressor.disconnect(); } catch {}
    try { rec.gain.disconnect(); } catch {}
    if (rec.audioEl) {
      rec.audioEl.pause();
      rec.audioEl.srcObject = null;
      rec.audioEl.remove();
    }
    this.peers.delete(peerId);
  }

  setGlobalIncomingAi(enabled) {
    this.aiIncomingGlobal = Boolean(enabled);
    for (const peerId of this.peers.keys()) {
      this.setPeerAiEnabled(peerId, this.aiIncomingGlobal);
    }
  }

  setPeerAiEnabled(peerId, enabled) {
    const rec = this.peers.get(peerId);
    if (!rec) return;
    rec.aiEnabled = Boolean(enabled);
    this._applyPeerAi(rec);
  }

  setPeerVolume(peerId, volume) {
    const rec = this.peers.get(peerId);
    if (!rec) return;
    rec.volume = Math.max(0, Math.min(2.0, Number(volume)));
    if (!rec.muted && this.ctx) {
      rec.gain.gain.setTargetAtTime(rec.volume, this.ctx.currentTime, 0.015);
    }
  }

  setPeerMuted(peerId, muted) {
    const rec = this.peers.get(peerId);
    if (!rec) return;
    rec.muted = Boolean(muted);
    if (this.ctx) {
      rec.gain.gain.setTargetAtTime(rec.muted ? 0 : rec.volume, this.ctx.currentTime, 0.015);
    }
  }

  setMasterVolume(volume) {
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(Math.max(0, Math.min(2.0, Number(volume))), this.ctx.currentTime, 0.015);
    }
  }

  // --- Walkie-Talkie / Roger Beep Tones ---

  playBeep(kind) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.connect(gain);
    gain.connect(this.masterGain);

    if (kind === 'ptt-on') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(660, now);
      osc.frequency.setValueAtTime(880, now + 0.045);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.08, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      osc.start(now);
      osc.stop(now + 0.12);
    } else if (kind === 'ptt-off') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(740, now);
      osc.frequency.setValueAtTime(520, now + 0.04);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.06, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.10);
      osc.start(now);
      osc.stop(now + 0.11);
    } else if (kind === 'join') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(523, now);
      osc.frequency.setValueAtTime(659, now + 0.07);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.07, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.start(now);
      osc.stop(now + 0.19);
    } else if (kind === 'leave') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(480, now);
      osc.frequency.setValueAtTime(340, now + 0.07);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.06, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
      osc.start(now);
      osc.stop(now + 0.18);
    }
  }

  // --- Audio Test Lab: Wind + Engine Simulator & Parallel A/B Recorder ---

  setSimulatedRideNoise(enabled) {
    if (!this.ctx || !this.outInputMix) return;
    if (enabled === this.simNoiseActive) return;
    this.simNoiseActive = Boolean(enabled);

    if (!this.simNoiseActive) {
      if (this.simNoiseNodes) {
        try { this.simNoiseNodes.windSrc.stop(); } catch {}
        try { this.simNoiseNodes.engineOsc1.stop(); } catch {}
        try { this.simNoiseNodes.engineOsc2.stop(); } catch {}
        try { this.simNoiseNodes.mixGain.disconnect(); } catch {}
        this.simNoiseNodes = null;
      }
      return;
    }

    // Generate realistic 2-second loopable highway wind buffeting + motorcycle exhaust rumble
    const length = this.ctx.sampleRate * 2;
    const noiseBuf = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      // Pink/brown turbulence mix mimicking 90 km/h helmet wind
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.950 * b2 + white * 0.048;
      const gust = 0.8 + 0.25 * Math.sin((2 * Math.PI * i) / (this.ctx.sampleRate * 0.7));
      data[i] = Math.max(-0.9, Math.min(0.9, (b0 + b1 + b2 + white * 0.06) * 2.2 * gust));
    }

    const windSrc = this.ctx.createBufferSource();
    windSrc.buffer = noiseBuf;
    windSrc.loop = true;

    const windBand = this.ctx.createBiquadFilter();
    windBand.type = 'bandpass';
    windBand.frequency.value = 420;
    windBand.Q.value = 0.65;

    // Motorcycle engine harmonic drone (~68 Hz + 136 Hz)
    const engineOsc1 = this.ctx.createOscillator();
    engineOsc1.type = 'sawtooth';
    engineOsc1.frequency.value = 68;

    const engineOsc2 = this.ctx.createOscillator();
    engineOsc2.type = 'triangle';
    engineOsc2.frequency.value = 136;

    const engineFilter = this.ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 260;

    const engineGain = this.ctx.createGain();
    engineGain.gain.value = 0.14;

    const mixGain = this.ctx.createGain();
    mixGain.gain.value = 0.28;

    windSrc.connect(windBand);
    windBand.connect(mixGain);
    engineOsc1.connect(engineFilter);
    engineOsc2.connect(engineFilter);
    engineFilter.connect(engineGain);
    engineGain.connect(mixGain);
    mixGain.connect(this.outInputMix);

    windSrc.start();
    engineOsc1.start();
    engineOsc2.start();

    this.simNoiseNodes = { windSrc, engineOsc1, engineOsc2, mixGain };
  }

  setLiveMonitorMode(mode) {
    // 'off' | 'ai' | 'raw'
    this.liveMonitorMode = mode;
    if (!this.ctx || !this.liveMonitorGain || !this.liveMonitorRawGain) return;
    const now = this.ctx.currentTime;
    this.liveMonitorGain.gain.setTargetAtTime(mode === 'ai' ? 0.9 : 0, now, 0.02);
    this.liveMonitorRawGain.gain.setTargetAtTime(mode === 'raw' ? 0.9 : 0, now, 0.02);
  }

  async recordABComparison(durationMs = 5000, onProgress) {
    if (!this.rawMixDest || !this.outDest) {
      throw new Error('Önce mikrofonun başlatılması gerekiyor.');
    }
    if (typeof MediaRecorder === 'undefined') {
      throw new Error('Bu tarayıcı ses kaydı karşılaştırmasını desteklemiyor.');
    }

    // Revoke previous URLs
    if (this.rawRecordingUrl) URL.revokeObjectURL(this.rawRecordingUrl);
    if (this.aiRecordingUrl) URL.revokeObjectURL(this.aiRecordingUrl);
    this.rawRecordingUrl = null;
    this.aiRecordingUrl = null;

    // Temporarily force AI ON and ensure mic isn't muted during comparison capture
    const prevMuted = this.muted;
    const prevAi = this.aiOutgoing;
    const prevMode = this.mode;
    this.setMuted(false);
    this.setAiOutgoing(true);
    if (prevMode === 'ptt') this.setPttPressed(true);
    if (prevMode === 'tap') this.setTapActive(true);

    const mimeTypes = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', ''];
    const mimeType = mimeTypes.find((m) => !m || MediaRecorder.isTypeSupported(m)) || '';
    const recOpts = mimeType ? { mimeType } : {};

    const rawChunks = [];
    const aiChunks = [];

    const rawRec = new MediaRecorder(this.rawMixDest.stream, recOpts);
    const aiRec = new MediaRecorder(this.outDest.stream, recOpts);

    rawRec.ondataavailable = (e) => { if (e.data && e.data.size > 0) rawChunks.push(e.data); };
    aiRec.ondataavailable = (e) => { if (e.data && e.data.size > 0) aiChunks.push(e.data); };

    const donePromise = new Promise((resolve) => {
      let finished = 0;
      const onStop = () => {
        finished++;
        if (finished === 2) {
          const type = mimeType || 'audio/webm';
          this.rawRecordingUrl = URL.createObjectURL(new Blob(rawChunks, { type }));
          this.aiRecordingUrl = URL.createObjectURL(new Blob(aiChunks, { type }));
          resolve({ rawUrl: this.rawRecordingUrl, aiUrl: this.aiRecordingUrl });
        }
      };
      rawRec.onstop = onStop;
      aiRec.onstop = onStop;
    });

    this.labRecording = true;
    rawRec.start();
    aiRec.start();

    const startTime = Date.now();
    const timer = setInterval(() => {
      const elapsed = Date.now() - startTime;
      const pct = Math.min(100, (elapsed / durationMs) * 100);
      if (onProgress) onProgress(pct, Math.max(0, (durationMs - elapsed) / 1000));
    }, 100);

    await new Promise((r) => setTimeout(r, durationMs));
    clearInterval(timer);
    if (onProgress) onProgress(100, 0);

    if (rawRec.state !== 'inactive') rawRec.stop();
    if (aiRec.state !== 'inactive') aiRec.stop();
    this.labRecording = false;

    // Restore prior outgoing settings
    this.setMuted(prevMuted);
    this.setAiOutgoing(prevAi);
    if (prevMode === 'ptt') this.setPttPressed(false);
    if (prevMode === 'tap') this.setTapActive(false);

    return donePromise;
  }

  // --- Full Cleanup ---

  stopAll() {
    this.setSimulatedRideNoise(false);
    this.setLiveMonitorMode('off');

    for (const peerId of [...this.peers.keys()]) {
      this.detachRemotePeer(peerId);
    }

    if (this.outWorklet) {
      try { this.outWorklet.port.postMessage({ type: 'destroy' }); } catch {}
      try { this.outWorklet.disconnect(); } catch {}
      this.outWorklet = null;
    }

    if (this.rawMicStream) {
      for (const t of this.rawMicStream.getTracks()) t.stop();
      this.rawMicStream = null;
    }
    this.micSource = null;
    this.outInputMix = null;
    this.outHighpass = null;
    this.outLowpass = null;
    this.outPresence = null;
    this.outCompressor = null;
    this.outDest = null;
    this.liveMonitorGain = null;
    this.liveMonitorRawGain = null;
  }
}
