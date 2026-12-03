/**
 * MotoSes RNNoise v0.2 AudioWorkletProcessor
 * - Runs RNNoise v0.2 WebAssembly neural denoiser (80+ dB wind/engine suppression)
 * - Automatic sample-rate adaptation (native 48 kHz or resampled Bluetooth HFP 44.1 / 16 kHz)
 * - Hybrid Neural VAD + RMS Smart Noise Gate with smooth click-free attack/hold/release
 * - Supports Outgoing (VOX / PTT / Tap-to-Talk / Mute) and Incoming (Per-Peer AI Cleaner) modes
 */

const FRAME_SIZE = 480; // RNNoise requires 480 samples (10 ms @ 48 kHz)
const INT16_SCALE = 32768.0;
const INV_INT16_SCALE = 1.0 / 32768.0;

class RingBuffer {
  constructor(capacity) {
    this.buf = new Float32Array(capacity);
    this.cap = capacity;
    this.readIdx = 0;
    this.writeIdx = 0;
    this.count = 0;
  }

  push(sample) {
    if (this.count >= this.cap) {
      // Overwrite oldest sample on overflow to prevent drift
      this.readIdx = (this.readIdx + 1) % this.cap;
      this.count--;
    }
    this.buf[this.writeIdx] = sample;
    this.writeIdx = (this.writeIdx + 1) % this.cap;
    this.count++;
  }

  pushZeros(n) {
    for (let i = 0; i < n; i++) this.push(0);
  }

  pop() {
    if (this.count <= 0) return 0;
    const s = this.buf[this.readIdx];
    this.readIdx = (this.readIdx + 1) % this.cap;
    this.count--;
    return s;
  }
}

class MotoSesRnnoiseProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};

    this.role = opts.role || 'outgoing'; // 'outgoing' | 'incoming' | 'lab'
    this.aiEnabled = opts.aiEnabled !== false;
    this.gateEnabled = opts.gateEnabled !== false;
    this.mode = opts.mode || 'vox'; // 'vox' | 'ptt' | 'tap'
    this.muted = Boolean(opts.muted);
    this.pttPressed = false;
    this.tapActive = false;
    this.tapHadSpeech = false;
    this.tapSilenceFrames = 0;
    this.tapAutoCloseFrames = 240; // ~2.4 seconds (240 * 10ms)

    // Neural VAD & Gate tuning
    this.vadThreshold = typeof opts.vadThreshold === 'number' ? opts.vadThreshold : (this.role === 'incoming' ? 0.30 : 0.62);
    this.rmsFloor = typeof opts.rmsFloor === 'number' ? opts.rmsFloor : (this.role === 'incoming' ? 0.0025 : 0.005);
    this.holdFrames = typeof opts.holdFrames === 'number' ? opts.holdFrames : (this.role === 'incoming' ? 55 : 44);
    this.attenuationFloor = this.role === 'incoming' ? 0.0 : 0.0; // Pure silence when closed

    // Envelope state (per-sample smoothing)
    this.currentGain = 0.0;
    this.targetGain = 0.0;
    this.holdCounter = 0;
    this.vadSmooth = 0.0;
    this.isTransmitting = false;
    this.lastTransmitting = false;

    // Sample-rate adaptation (48kHz native vs resampled Bluetooth HFP)
    this.nativeRate = sampleRate;
    this.needsResample = this.nativeRate !== 48000;
    this.inStep = this.nativeRate / 48000;
    this.outStep = 48000 / this.nativeRate;
    this.inPhase = 0;
    this.outPhase = 0;
    this.prevInSample = 0;
    this.prevOutSample = 0;
    this.rawInQueue = [];

    // 48kHz framing buffers
    this.frameIn = new Float32Array(FRAME_SIZE);
    this.frameInPos = 0;
    this.outRing = new RingBuffer(Math.max(4096, Math.ceil(this.nativeRate * 0.2)));
    // Pre-prime output ring with 12ms latency cushion to avoid underrun clicks
    this.outRing.pushZeros(Math.ceil(this.nativeRate * 0.012));

    // Telemetry accumulators (~15 Hz updates)
    this.telemetryCounter = 0;
    this.telemetryInterval = Math.max(1, Math.round(this.nativeRate / 128 / 15));
    this.lastInputRms = 0;
    this.lastOutputRms = 0;
    this.lastReductionDb = 0;
    this.lastVad = 0;

    // WASM RNNoise v0.2 state
    this.wasmReady = false;
    this.destroyed = false;
    this.memory = null;
    this.exp = null;
    this.rnnoiseState = 0;
    this.inPtr = 0;
    this.outPtr = 0;

    if (opts.wasmBytes) {
      this._initWasm(opts.wasmBytes);
    }

    this.port.onmessage = (event) => this._handleMessage(event.data);
  }

  async _initWasm(wasmBytes) {
    try {
      let memoryRef = null;
      const imports = {
        a: {
          b: (dest, src, num) => {
            new Uint8Array(memoryRef.buffer).copyWithin(dest, src, src + num);
          },
          a: (requestedSize) => {
            try {
              const delta = requestedSize - memoryRef.buffer.byteLength;
              if (delta <= 0) return 1;
              const pages = (delta + 65535) >>> 16;
              memoryRef.grow(pages);
              return 1;
            } catch {
              return 0;
            }
          }
        }
      };

      const result = await WebAssembly.instantiate(wasmBytes, imports);
      if (this.destroyed) return;

      const exp = result.instance.exports;
      memoryRef = exp.c;
      this.memory = exp.c;
      this.exp = exp;

      // RNNoise v0.2 export mapping (verified from @jitsi/rnnoise-wasm rnnoise-sync.js):
      // c: memory, d: ctors, e: malloc, f: free, g: rnnoise_init, h: rnnoise_create, i: rnnoise_destroy, j: rnnoise_process_frame
      exp.d();
      this.rnnoiseState = exp.h(0);
      this.inPtr = exp.e(FRAME_SIZE * 4);
      this.outPtr = exp.e(FRAME_SIZE * 4);
      this.wasmReady = true;

      this.port.postMessage({ type: 'ready', sampleRate: this.nativeRate });
    } catch (err) {
      this.port.postMessage({ type: 'error', message: String(err && err.message ? err.message : err) });
    }
  }

  _handleMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    switch (msg.type) {
      case 'config': {
        if (typeof msg.aiEnabled === 'boolean') this.aiEnabled = msg.aiEnabled;
        if (typeof msg.gateEnabled === 'boolean') this.gateEnabled = msg.gateEnabled;
        if (typeof msg.mode === 'string') {
          this.mode = msg.mode;
          if (this.mode !== 'tap') {
            this.tapActive = false;
            this.tapHadSpeech = false;
            this.tapSilenceFrames = 0;
          }
        }
        if (typeof msg.muted === 'boolean') this.muted = msg.muted;
        if (typeof msg.vadThreshold === 'number') this.vadThreshold = Math.max(0.05, Math.min(0.95, msg.vadThreshold));
        if (typeof msg.rmsFloor === 'number') this.rmsFloor = Math.max(0.0005, Math.min(0.08, msg.rmsFloor));
        if (typeof msg.holdFrames === 'number') this.holdFrames = Math.max(10, Math.min(150, msg.holdFrames));
        if (typeof msg.tapAutoCloseFrames === 'number') this.tapAutoCloseFrames = msg.tapAutoCloseFrames;
        break;
      }
      case 'ptt': {
        this.pttPressed = Boolean(msg.pressed);
        break;
      }
      case 'tap': {
        this.tapActive = Boolean(msg.active);
        this.tapHadSpeech = false;
        this.tapSilenceFrames = 0;
        break;
      }
      case 'destroy': {
        this.destroyed = true;
        if (this.wasmReady && this.exp) {
          try {
            if (this.rnnoiseState) this.exp.i(this.rnnoiseState);
            if (this.inPtr) this.exp.f(this.inPtr);
            if (this.outPtr) this.exp.f(this.outPtr);
          } catch {
            // ignore cleanup error
          }
          this.wasmReady = false;
        }
        break;
      }
      default:
        break;
    }
  }

  _process48kFrame() {
    // Compute raw input RMS before AI processing
    let inSq = 0;
    for (let i = 0; i < FRAME_SIZE; i++) {
      const s = this.frameIn[i];
      inSq += s * s;
    }
    const inRms = Math.sqrt(inSq / FRAME_SIZE);
    this.lastInputRms = inRms;

    let vad = 0;
    let processed = this.frameIn;

    if (this.wasmReady) {
      const heap = new Float32Array(this.memory.buffer);
      const inOff = this.inPtr >> 2;
      const outOff = this.outPtr >> 2;

      for (let i = 0; i < FRAME_SIZE; i++) {
        heap[inOff + i] = this.frameIn[i] * INT16_SCALE;
      }

      vad = this.exp.j(this.rnnoiseState, this.outPtr, this.inPtr);

      if (this.aiEnabled) {
        const heapAfter = new Float32Array(this.memory.buffer);
        processed = new Float32Array(FRAME_SIZE);
        for (let i = 0; i < FRAME_SIZE; i++) {
          processed[i] = heapAfter[outOff + i] * INV_INT16_SCALE;
        }
      }
    } else {
      // Fallback VAD heuristic before WASM finishes compiling (~15ms)
      vad = inRms > this.rmsFloor * 2 ? 0.7 : 0.0;
    }

    // Smooth VAD quickly upward (instant speech catch), moderately downward
    if (vad > this.vadSmooth) {
      this.vadSmooth = this.vadSmooth * 0.35 + vad * 0.65;
    } else {
      this.vadSmooth = this.vadSmooth * 0.78 + vad * 0.22;
    }
    this.lastVad = vad;

    // Determine gate target gain based on role and speaking mode
    const speechDetected = this.vadSmooth >= this.vadThreshold && inRms >= this.rmsFloor;
    let shouldOpen = false;

    if (this.muted) {
      shouldOpen = false;
      this.holdCounter = 0;
    } else if (this.role === 'incoming') {
      if (!this.gateEnabled || !this.aiEnabled) {
        shouldOpen = true;
      } else if (speechDetected || vad >= this.vadThreshold) {
        shouldOpen = true;
        this.holdCounter = this.holdFrames;
      } else if (this.holdCounter > 0) {
        shouldOpen = true;
        this.holdCounter--;
      } else {
        shouldOpen = false;
      }
    } else {
      // Outgoing or Lab mode
      if (this.mode === 'ptt') {
        shouldOpen = this.pttPressed;
      } else if (this.mode === 'tap') {
        if (this.tapActive) {
          shouldOpen = true;
          if (speechDetected) {
            this.tapHadSpeech = true;
            this.tapSilenceFrames = 0;
          } else {
            this.tapSilenceFrames++;
            // Allow 4.5s wait if rider hasn't spoken yet, or tapAutoCloseFrames after speech stops
            const limit = this.tapHadSpeech ? this.tapAutoCloseFrames : Math.max(this.tapAutoCloseFrames, 450);
            if (this.tapSilenceFrames >= limit) {
              this.tapActive = false;
              this.tapHadSpeech = false;
              this.tapSilenceFrames = 0;
              shouldOpen = false;
              this.port.postMessage({ type: 'tap-auto-closed' });
            }
          }
        } else {
          shouldOpen = false;
        }
      } else {
        // VOX (Otomatik Konuşma Algılama)
        if (!this.gateEnabled) {
          shouldOpen = true;
        } else if (speechDetected) {
          shouldOpen = true;
          this.holdCounter = this.holdFrames;
        } else if (this.holdCounter > 0) {
          shouldOpen = true;
          this.holdCounter--;
        } else {
          shouldOpen = false;
        }
      }
    }

    this.targetGain = shouldOpen ? 1.0 : this.attenuationFloor;
    this.isTransmitting = shouldOpen;

    if (this.isTransmitting !== this.lastTransmitting) {
      this.lastTransmitting = this.isTransmitting;
      this.port.postMessage({
        type: 'tx-state',
        transmitting: this.isTransmitting
      });
    }

    // Apply click-free per-sample gain envelope & compute output RMS
    // Fast 10ms attack (~0.002/sample), silky 160ms release (~0.00013/sample)
    const attackCoeff = 0.006;
    const releaseCoeff = 0.00045;
    let outSq = 0;
    const gatedFrame = new Float32Array(FRAME_SIZE);

    for (let i = 0; i < FRAME_SIZE; i++) {
      if (this.currentGain < this.targetGain) {
        this.currentGain = Math.min(this.targetGain, this.currentGain + attackCoeff);
      } else if (this.currentGain > this.targetGain) {
        this.currentGain = Math.max(this.targetGain, this.currentGain - releaseCoeff);
      }
      const s = processed[i] * this.currentGain;
      gatedFrame[i] = s;
      outSq += s * s;
    }

    const outRms = Math.sqrt(outSq / FRAME_SIZE);
    this.lastOutputRms = outRms;

    if (inRms > 0.0003) {
      const ratio = inRms / Math.max(0.00002, outRms);
      const db = Math.max(0, Math.min(60, 20 * Math.log10(ratio)));
      this.lastReductionDb = this.lastReductionDb * 0.7 + db * 0.3;
    } else {
      this.lastReductionDb = this.lastReductionDb * 0.85;
    }

    // Push processed 48kHz samples into output ring (resampling back if needed)
    if (!this.needsResample) {
      for (let i = 0; i < FRAME_SIZE; i++) {
        this.outRing.push(gatedFrame[i]);
      }
    } else {
      // Resample 48kHz -> nativeRate via linear interpolation
      let pos = this.outPhase;
      while (pos < FRAME_SIZE) {
        const idx = Math.floor(pos);
        const frac = pos - idx;
        const s0 = idx === 0 ? this.prevOutSample : gatedFrame[idx - 1];
        const s1 = gatedFrame[idx];
        this.outRing.push(s0 + (s1 - s0) * frac);
        pos += this.outStep;
      }
      this.outPhase = pos - FRAME_SIZE;
      this.prevOutSample = gatedFrame[FRAME_SIZE - 1];
    }
  }

  process(inputs, outputs) {
    if (this.destroyed) return false;

    const input = inputs[0];
    const output = outputs[0];
    if (!output || !output[0]) return true;

    const outChan = output[0];
    const blockLen = outChan.length; // usually 128

    if (!input || !input[0]) {
      outChan.fill(0);
      return true;
    }

    // Downmix to mono if stereo input
    const chan0 = input[0];
    const chan1 = input.length > 1 ? input[1] : null;

    if (!this.needsResample) {
      for (let i = 0; i < blockLen; i++) {
        const s = chan1 ? 0.5 * (chan0[i] + chan1[i]) : chan0[i];
        this.frameIn[this.frameInPos++] = s;
        if (this.frameInPos === FRAME_SIZE) {
          this._process48kFrame();
          this.frameInPos = 0;
        }
      }
    } else {
      // Linear resample nativeRate -> 48kHz
      for (let i = 0; i < blockLen; i++) {
        const s = chan1 ? 0.5 * (chan0[i] + chan1[i]) : chan0[i];
        this.rawInQueue.push(s);
      }

      while (this.inPhase < this.rawInQueue.length) {
        const idx = Math.floor(this.inPhase);
        const frac = this.inPhase - idx;
        const s0 = idx === 0 ? this.prevInSample : this.rawInQueue[idx - 1];
        const s1 = this.rawInQueue[idx];
        this.frameIn[this.frameInPos++] = s0 + (s1 - s0) * frac;
        if (this.frameInPos === FRAME_SIZE) {
          this._process48kFrame();
          this.frameInPos = 0;
        }
        this.inPhase += this.inStep;
      }

      if (this.rawInQueue.length > 0) {
        this.prevInSample = this.rawInQueue[this.rawInQueue.length - 1];
        this.inPhase -= this.rawInQueue.length;
        this.rawInQueue.length = 0;
      }
    }

    // Drain output ring to all output channels
    for (let i = 0; i < blockLen; i++) {
      outChan[i] = this.outRing.pop();
    }
    for (let c = 1; c < output.length; c++) {
      output[c].set(outChan);
    }

    // Post periodic telemetry (~15 Hz)
    this.telemetryCounter++;
    if (this.telemetryCounter >= this.telemetryInterval) {
      this.telemetryCounter = 0;
      const inputDb = 20 * Math.log10(Math.max(0.00003, this.lastInputRms));
      const outputDb = 20 * Math.log10(Math.max(0.00003, this.lastOutputRms));
      this.port.postMessage({
        type: 'telemetry',
        vad: this.lastVad,
        vadSmooth: this.vadSmooth,
        inputDb,
        outputDb,
        reductionDb: this.lastReductionDb,
        transmitting: this.isTransmitting,
        gateGain: this.currentGain
      });
    }

    return true;
  }
}

registerProcessor('motoses-rnnoise-processor', MotoSesRnnoiseProcessor);
