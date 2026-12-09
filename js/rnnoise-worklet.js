/**
 * MotoSes RNNoise v0.2 AudioWorkletProcessor (v3 — "Kesintisiz İnsan Sesi")
 *
 * - RNNoise v0.2 WebAssembly neural denoiser (wind / engine / tire noise removal)
 * - Automatic sample-rate adaptation (48 kHz native or resampled Bluetooth HFP 44.1 / 16 kHz)
 * - Speech-first smart gate designed NOT to chop words:
 *     • 30 ms lookahead: the gate opens before the first syllable reaches the output
 *     • Hysteresis: opening needs a confident voice decision, staying open needs much less
 *     • Long hold (~0.5 s) + slow 180 ms release so pauses between words are not cut
 *     • Soft floor (-34 dB) instead of hard digital silence in VOX mode (no "pumping")
 * - Zero allocations inside the audio callback (prevents GC hiccups on phones)
 * - Roles: 'outgoing' (VOX / PTT / Tap / Mute), 'incoming' (optional cleaner, never gates), 'lab'
 */

const FRAME_SIZE = 480; // RNNoise requires 480 samples (10 ms @ 48 kHz)
const INT16_SCALE = 32768.0;
const INV_INT16_SCALE = 1.0 / 32768.0;
const LOOKAHEAD_FRAMES = 3; // 30 ms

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
    this.gateEnabled = this.role === 'incoming' ? false : opts.gateEnabled !== false;
    this.mode = opts.mode || 'vox'; // 'vox' | 'ptt' | 'tap'
    this.muted = Boolean(opts.muted);
    this.pttPressed = false;
    this.tapActive = false;
    this.tapHadSpeech = false;
    this.tapSilenceFrames = 0;
    this.tapAutoCloseFrames = 260; // ~2.6 s of silence after speech

    // Speech gate tuning
    this.vadThreshold = typeof opts.vadThreshold === 'number' ? opts.vadThreshold : 0.5;
    this.rmsFloor = typeof opts.rmsFloor === 'number' ? opts.rmsFloor : 0.003;
    this.holdFrames = typeof opts.holdFrames === 'number' ? opts.holdFrames : 55;
    this.softFloor = typeof opts.softFloor === 'number' ? opts.softFloor : 0.02; // -34 dB
    this.dryMix = typeof opts.dryMix === 'number' ? opts.dryMix : 0.0;

    // Envelope state
    this.currentGain = 0.0;
    this.targetGain = 0.0;
    this.holdCounter = 0;
    this.vadSmooth = 0.0;
    this.gateOpen = false;
    this.isTransmitting = false;
    this.lastTransmitting = false;
    this.attackStep = 1 / (0.004 * 48000); // ~4 ms fade-in (happens inside lookahead)
    this.releaseStep = 1 / (0.18 * 48000); // ~180 ms fade-out

    // Sample-rate adaptation
    this.nativeRate = sampleRate;
    this.needsResample = this.nativeRate !== 48000;
    this.inStep = this.nativeRate / 48000;
    this.outStep = 48000 / this.nativeRate;
    this.inPhase = 0;
    this.outPhase = 0;
    this.prevInSample = 0;
    this.prevOutSample = 0;
    this.rawIn = new Float32Array(1024);
    this.rawInLen = 0;

    // 48 kHz framing + preallocated work buffers (no GC in audio thread)
    this.frameIn = new Float32Array(FRAME_SIZE);
    this.frameInPos = 0;
    this.processed = new Float32Array(FRAME_SIZE);
    this.gated = new Float32Array(FRAME_SIZE);
    this.delayLine = new Float32Array(FRAME_SIZE * LOOKAHEAD_FRAMES);
    this.dryDelay = new Float32Array(FRAME_SIZE * LOOKAHEAD_FRAMES);
    this.delayPos = 0; // frame slot index
    this.useLookahead = this.role !== 'incoming';

    this.outRing = new RingBuffer(Math.max(8192, Math.ceil(this.nativeRate * 0.25)));
    // Latency cushion (~12 ms) so frame-boundary jitter never underruns
    this.outRing.pushZeros(Math.ceil(this.nativeRate * 0.012));

    // Telemetry (~15 Hz)
    this.telemetryCounter = 0;
    this.telemetryInterval = Math.max(1, Math.round(this.nativeRate / 128 / 15));
    this.lastInputRms = 0;
    this.lastOutputRms = 0;
    this.lastReductionDb = 0;
    this.lastVad = 0;

    // WASM state
    this.wasmReady = false;
    this.destroyed = false;
    this.memory = null;
    this.heap = null;
    this.exp = null;
    this.rnnoiseState = 0;
    this.inPtr = 0;
    this.outPtr = 0;

    if (opts.wasmBytes) this._initWasm(opts.wasmBytes);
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
              memoryRef.grow((delta + 65535) >>> 16);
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

      // RNNoise v0.2 export map (@jitsi/rnnoise-wasm rnnoise-sync.js):
      // c memory, d ctors, e malloc, f free, g init, h create, i destroy, j process_frame
      exp.d();
      this.rnnoiseState = exp.h(0);
      this.inPtr = exp.e(FRAME_SIZE * 4);
      this.outPtr = exp.e(FRAME_SIZE * 4);
      this.heap = new Float32Array(this.memory.buffer);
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
        if (typeof msg.gateEnabled === 'boolean' && this.role !== 'incoming') this.gateEnabled = msg.gateEnabled;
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
        if (typeof msg.rmsFloor === 'number') this.rmsFloor = Math.max(0.0003, Math.min(0.08, msg.rmsFloor));
        if (typeof msg.holdFrames === 'number') this.holdFrames = Math.max(15, Math.min(200, msg.holdFrames));
        if (typeof msg.softFloor === 'number') this.softFloor = Math.max(0, Math.min(0.2, msg.softFloor));
        if (typeof msg.dryMix === 'number') this.dryMix = Math.max(0, Math.min(0.5, msg.dryMix));
        if (typeof msg.tapAutoCloseFrames === 'number') this.tapAutoCloseFrames = msg.tapAutoCloseFrames;
        break;
      }
      case 'ptt':
        this.pttPressed = Boolean(msg.pressed);
        break;
      case 'tap':
        this.tapActive = Boolean(msg.active);
        this.tapHadSpeech = false;
        this.tapSilenceFrames = 0;
        break;
      case 'destroy':
        this.destroyed = true;
        if (this.wasmReady && this.exp) {
          try {
            if (this.rnnoiseState) this.exp.i(this.rnnoiseState);
            if (this.inPtr) this.exp.f(this.inPtr);
            if (this.outPtr) this.exp.f(this.outPtr);
          } catch {
            // ignore
          }
          this.wasmReady = false;
        }
        break;
      default:
        break;
    }
  }

  /** Voice decision with hysteresis + hold. Returns true while speech (or its tail) is present. */
  _speechGate(vad, inRms) {
    const openThr = this.vadThreshold;
    const closeThr = Math.max(0.08, openThr * 0.45);
    const loud = inRms >= this.rmsFloor;

    if (!this.gateOpen) {
      if ((vad >= openThr || this.vadSmooth >= openThr) && loud) {
        this.gateOpen = true;
        this.holdCounter = this.holdFrames;
      }
    } else if (this.vadSmooth >= closeThr || vad >= openThr) {
      this.holdCounter = this.holdFrames; // still talking (incl. soft consonants)
    } else if (this.holdCounter > 0) {
      this.holdCounter--;
    } else {
      this.gateOpen = false;
    }
    return this.gateOpen;
  }

  _process48kFrame() {
    const frameIn = this.frameIn;
    let inSq = 0;
    for (let i = 0; i < FRAME_SIZE; i++) inSq += frameIn[i] * frameIn[i];
    const inRms = Math.sqrt(inSq / FRAME_SIZE);
    this.lastInputRms = inRms;

    let vad = 0;
    const processed = this.processed;

    if (this.wasmReady) {
      if (this.heap.buffer !== this.memory.buffer) this.heap = new Float32Array(this.memory.buffer);
      const heap = this.heap;
      const inOff = this.inPtr >> 2;
      const outOff = this.outPtr >> 2;
      for (let i = 0; i < FRAME_SIZE; i++) heap[inOff + i] = frameIn[i] * INT16_SCALE;
      vad = this.exp.j(this.rnnoiseState, this.outPtr, this.inPtr);
      if (this.heap.buffer !== this.memory.buffer) this.heap = new Float32Array(this.memory.buffer);
      if (this.aiEnabled) {
        const h = this.heap;
        const mix = this.dryMix;
        for (let i = 0; i < FRAME_SIZE; i++) processed[i] = h[outOff + i] * INV_INT16_SCALE + frameIn[i] * mix;
      } else {
        processed.set(frameIn);
      }
    } else {
      processed.set(frameIn);
      vad = inRms > this.rmsFloor * 2 ? 0.7 : 0.0;
    }

    // Fast attack / slow decay VAD smoothing
    if (vad > this.vadSmooth) this.vadSmooth = this.vadSmooth * 0.3 + vad * 0.7;
    else this.vadSmooth = this.vadSmooth * 0.86 + vad * 0.14;
    this.lastVad = vad;

    // ---- Decide gate target ----
    let shouldOpen = false;
    let floor = 0;
    const speech = this._speechGate(vad, inRms);

    if (this.muted) {
      shouldOpen = false;
      this.gateOpen = false;
      this.holdCounter = 0;
    } else if (this.role === 'incoming') {
      shouldOpen = true; // incoming audio is never gated (sender already gated it)
    } else if (this.mode === 'ptt') {
      shouldOpen = this.pttPressed;
    } else if (this.mode === 'tap') {
      if (this.tapActive) {
        shouldOpen = true;
        if (speech && vad >= this.vadThreshold * 0.6) {
          this.tapHadSpeech = true;
          this.tapSilenceFrames = 0;
        } else if (!speech) {
          this.tapSilenceFrames++;
          const limit = this.tapHadSpeech ? this.tapAutoCloseFrames : Math.max(this.tapAutoCloseFrames, 450);
          if (this.tapSilenceFrames >= limit) {
            this.tapActive = false;
            this.tapHadSpeech = false;
            this.tapSilenceFrames = 0;
            shouldOpen = false;
            this.port.postMessage({ type: 'tap-auto-closed' });
          }
        }
      }
    } else {
      // VOX
      shouldOpen = !this.gateEnabled || speech;
      floor = this.aiEnabled ? this.softFloor : 0;
    }

    this.targetGain = shouldOpen ? 1.0 : floor;
    this.isTransmitting = shouldOpen;
    if (this.isTransmitting !== this.lastTransmitting) {
      this.lastTransmitting = this.isTransmitting;
      this.port.postMessage({ type: 'tx-state', transmitting: this.isTransmitting });
    }

    // ---- Lookahead: gain decided now is applied to audio from 30 ms ago ----
    let src = processed;
    if (this.useLookahead) {
      const off = this.delayPos * FRAME_SIZE;
      const gated = this.gated;
      for (let i = 0; i < FRAME_SIZE; i++) {
        gated[i] = this.delayLine[off + i];
        this.delayLine[off + i] = processed[i];
      }
      this.delayPos = (this.delayPos + 1) % LOOKAHEAD_FRAMES;
      src = gated;
    }

    // ---- Smooth gain envelope ----
    const out = this.gated;
    let outSq = 0;
    let g = this.currentGain;
    const tgt = this.targetGain;
    const up = this.attackStep;
    const down = this.releaseStep;
    for (let i = 0; i < FRAME_SIZE; i++) {
      if (g < tgt) g = g + up > tgt ? tgt : g + up;
      else if (g > tgt) g = g - down < tgt ? tgt : g - down;
      const s = src[i] * g;
      out[i] = s;
      outSq += s * s;
    }
    this.currentGain = g;

    const outRms = Math.sqrt(outSq / FRAME_SIZE);
    this.lastOutputRms = outRms;
    if (inRms > 0.0003) {
      const db = Math.max(0, Math.min(60, 20 * Math.log10(inRms / Math.max(0.00002, outRms))));
      this.lastReductionDb = this.lastReductionDb * 0.7 + db * 0.3;
    } else {
      this.lastReductionDb *= 0.85;
    }

    // ---- Output (resample back if needed) ----
    if (!this.needsResample) {
      for (let i = 0; i < FRAME_SIZE; i++) this.outRing.push(out[i]);
    } else {
      let pos = this.outPhase;
      while (pos < FRAME_SIZE) {
        const idx = Math.floor(pos);
        const frac = pos - idx;
        const s0 = idx === 0 ? this.prevOutSample : out[idx - 1];
        const s1 = out[idx];
        this.outRing.push(s0 + (s1 - s0) * frac);
        pos += this.outStep;
      }
      this.outPhase = pos - FRAME_SIZE;
      this.prevOutSample = out[FRAME_SIZE - 1];
    }
  }

  _pushFrameSample(s) {
    this.frameIn[this.frameInPos++] = s;
    if (this.frameInPos === FRAME_SIZE) {
      this._process48kFrame();
      this.frameInPos = 0;
    }
  }

  process(inputs, outputs) {
    if (this.destroyed) return false;

    const input = inputs[0];
    const output = outputs[0];
    if (!output || !output[0]) return true;

    const outChan = output[0];
    const blockLen = outChan.length;

    if (input && input[0]) {
      const chan0 = input[0];
      const chan1 = input.length > 1 ? input[1] : null;

      if (!this.needsResample) {
        for (let i = 0; i < blockLen; i++) {
          this._pushFrameSample(chan1 ? 0.5 * (chan0[i] + chan1[i]) : chan0[i]);
        }
      } else {
        const raw = this.rawIn;
        let n = 0;
        for (let i = 0; i < blockLen && n < raw.length; i++) {
          raw[n++] = chan1 ? 0.5 * (chan0[i] + chan1[i]) : chan0[i];
        }
        while (this.inPhase < n) {
          const idx = Math.floor(this.inPhase);
          const frac = this.inPhase - idx;
          const s0 = idx === 0 ? this.prevInSample : raw[idx - 1];
          const s1 = raw[idx];
          this._pushFrameSample(s0 + (s1 - s0) * frac);
          this.inPhase += this.inStep;
        }
        if (n > 0) {
          this.prevInSample = raw[n - 1];
          this.inPhase -= n;
        }
      }
    } else {
      // No input connected yet: keep the clock running with silence
      for (let i = 0; i < blockLen; i++) this._pushFrameSample(0);
    }

    for (let i = 0; i < blockLen; i++) outChan[i] = this.outRing.pop();
    for (let c = 1; c < output.length; c++) output[c].set(outChan);

    this.telemetryCounter++;
    if (this.telemetryCounter >= this.telemetryInterval) {
      this.telemetryCounter = 0;
      this.port.postMessage({
        type: 'telemetry',
        vad: this.lastVad,
        vadSmooth: this.vadSmooth,
        inputDb: 20 * Math.log10(Math.max(0.00003, this.lastInputRms)),
        outputDb: 20 * Math.log10(Math.max(0.00003, this.lastOutputRms)),
        reductionDb: this.lastReductionDb,
        transmitting: this.isTransmitting,
        gateGain: this.currentGain
      });
    }

    return true;
  }
}

registerProcessor('motoses-rnnoise-processor', MotoSesRnnoiseProcessor);
