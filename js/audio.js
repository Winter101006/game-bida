// Pure Web Audio API Procedural Billiard Sound Engine (zero external MP3 dependencies)

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
    this.noiseBuffer = null;
    this.lastBallHitAt = 0;
    this.lastBallNoiseAt = 0;
    this.lastRailHitAt = 0;
  }

  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    try {
      this.ctx = new AudioCtx();
      if (this.ctx.createDynamicsCompressor) {
        const comp = this.ctx.createDynamicsCompressor();
        comp.threshold.value = -14;
        comp.knee.value = 18;
        comp.ratio.value = 8;
        comp.attack.value = 0.002;
        comp.release.value = 0.12;
        comp.connect(this.ctx.destination);
        this.master = comp;
      } else {
        this.master = this.ctx.destination;
      }
      this._buildNoiseBuffer();
    } catch {
      this.ctx = null;
      this.master = null;
    }
  }

  _buildNoiseBuffer() {
    if (!this.ctx) return;
    const len = this.ctx.sampleRate * 0.4;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buf;
  }

  setMuted(muted) {
    this.muted = !!muted;
  }

  _canPlay() {
    return !this.muted && this.ctx && this.ctx.state === 'running';
  }

  _out() {
    return this.master || this.ctx?.destination;
  }

  playCueStrike(power = 0.6) {
    this.init();
    if (!this._canPlay()) return;
    const t = this.ctx.currentTime;
    const out = this._out();
    const p = Math.min(1, Math.max(0.05, power));
    const vol = 0.14 + p * 0.30;

    // Warm maple shaft resonance + leather tip thump
    const sub = this.ctx.createOscillator();
    const subG = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(112 + p * 65, t);
    sub.frequency.exponentialRampToValueAtTime(44, t + 0.068);
    subG.gain.setValueAtTime(vol * 0.72, t);
    subG.gain.exponentialRampToValueAtTime(0.001, t + 0.072);
    sub.connect(subG);
    subG.connect(out);
    sub.start(t);
    sub.stop(t + 0.076);

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(260 + p * 195, t);
    osc.frequency.exponentialRampToValueAtTime(78, t + 0.052);
    gain.gain.setValueAtTime(vol * 0.85, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.058);
    osc.connect(gain);
    gain.connect(out);
    osc.start(t);
    osc.stop(t + 0.064);

    // Chalked leather tip bandpass noise transient
    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 1950 + p * 1050;
      filter.Q.value = 1.9;
      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(vol * 0.68, t);
      nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.036);
      src.connect(filter);
      filter.connect(nGain);
      nGain.connect(out);
      src.start(t);
      src.stop(t + 0.042);
    }
  }

  playBallHit(speed = 400) {
    if (!this._canPlay()) return;
    const now = performance.now();
    if (now - this.lastBallHitAt < 14) return;
    this.lastBallHitAt = now;

    const norm = Math.max(0.04, Math.min(1, speed / 1200));
    const t = this.ctx.currentTime;
    const out = this._out();

    // Aramith phenolic resin modal acoustics: ultra-crisp 2.15k + 3.45k + 5.1k partials & throttled 3ms noise crack
    const freqs = [2150 + norm * 420, 3450 + norm * 520, 5100 + norm * 650];
    const gains = [0.22, 0.14, 0.08];
    const ampScale = 0.12 + norm * 0.92;

    for (let i = 0; i < 3; i++) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freqs[i], t);
      osc.frequency.exponentialRampToValueAtTime(freqs[i] * 0.56, t + 0.024);
      gain.gain.setValueAtTime(gains[i] * ampScale, t);
      gain.gain.exponentialRampToValueAtTime(0.0008, t + 0.028);
      osc.connect(gain);
      gain.connect(out);
      osc.start(t);
      osc.stop(t + 0.032);
    }

    if (this.noiseBuffer && (now - this.lastBallNoiseAt >= 22)) {
      this.lastBallNoiseAt = now;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 3200 + norm * 1400;
      bp.Q.value = 2.4;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.05 + norm * 0.24, t);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 0.012);
      src.connect(bp);
      bp.connect(ng);
      ng.connect(out);
      src.start(t);
      src.stop(t + 0.016);
    }
  }

  playRailHit(speed = 300) {
    if (!this._canPlay()) return;
    const now = performance.now();
    if (now - this.lastRailHitAt < 24) return;
    this.lastRailHitAt = now;

    const norm = Math.max(0.05, Math.min(1, speed / 950));
    const t = this.ctx.currentTime;
    const out = this._out();

    // Rubber cushion low thump + hardwood rail apron body
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(118 + norm * 42, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.082);
    gain.gain.setValueAtTime(0.045 + norm * 0.24, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.088);
    osc.connect(gain);
    gain.connect(out);
    osc.start(t);
    osc.stop(t + 0.094);

    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 340 + norm * 220;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.025 + norm * 0.12, t);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 0.048);
      src.connect(lp);
      lp.connect(ng);
      ng.connect(out);
      src.start(t);
      src.stop(t + 0.052);
    }
  }

  playPocketDrop() {
    if (!this._canPlay()) return;
    const t = this.ctx.currentTime;
    const out = this._out();

    // Soft leather pocket drop cup thud + wooden return track clink
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(165, t);
    osc.frequency.exponentialRampToValueAtTime(52, t + 0.14);
    gain.gain.setValueAtTime(0.24, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    osc.connect(gain);
    gain.connect(out);
    osc.start(t);
    osc.stop(t + 0.17);

    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 540;
      bp.Q.value = 1.4;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.11, t + 0.04);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
      src.connect(bp);
      bp.connect(ng);
      ng.connect(out);
      src.start(t + 0.04);
      src.stop(t + 0.16);
    }

    const clink = this.ctx.createOscillator();
    const cGain = this.ctx.createGain();
    clink.type = 'triangle';
    clink.frequency.setValueAtTime(940, t + 0.13);
    clink.frequency.exponentialRampToValueAtTime(640, t + 0.22);
    cGain.gain.setValueAtTime(0.001, t);
    cGain.gain.setValueAtTime(0.095, t + 0.13);
    cGain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
    clink.connect(cGain);
    cGain.connect(out);
    clink.start(t + 0.12);
    clink.stop(t + 0.25);
  }

  playTick(urgent = false) {
    if (!this._canPlay()) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(urgent ? 980 : 720, t);
    gain.gain.setValueAtTime(urgent ? 0.09 : 0.05, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.04);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(t);
    osc.stop(t + 0.045);
  }

  playFoul() {
    if (!this._canPlay()) return;
    const t = this.ctx.currentTime;
    [220, 175].forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 700;
      const start = t + idx * 0.11;
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.10, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.14);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(start);
      osc.stop(start + 0.15);
    });
  }

  playWin() {
    if (!this._canPlay()) return;
    const t = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      const start = t + idx * 0.09;
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.14, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.34);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(start);
      osc.stop(start + 0.35);
    });
  }

  playUiClick() {
    this.init();
    if (!this._canPlay()) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(540, t);
    osc.frequency.exponentialRampToValueAtTime(340, t + 0.02);
    gain.gain.setValueAtTime(0.045, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.022);
    osc.connect(gain);
    gain.connect(this._out());
    osc.start(t);
    osc.stop(t + 0.025);
  }

  playPowerTick(step = 1) {
    this.init();
    if (!this._canPlay()) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    const baseF = 440 + Math.min(4, Math.max(1, step)) * 95;
    osc.frequency.setValueAtTime(baseF, t);
    osc.frequency.exponentialRampToValueAtTime(baseF * 0.72, t + 0.016);
    gain.gain.setValueAtTime(0.032, t);
    gain.gain.exponentialRampToValueAtTime(0.0008, t + 0.018);
    osc.connect(gain);
    gain.connect(this._out());
    osc.start(t);
    osc.stop(t + 0.021);
  }
}

export const audio = new SoundEngine();
