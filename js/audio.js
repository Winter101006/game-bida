// Pure Web Audio API Procedural Billiard Sound Engine (zero external MP3 dependencies)

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
    this.noiseBuffer = null;
    this.lastBallHitAt = 0;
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
    const vol = 0.14 + Math.min(1, power) * 0.28;

    // Crisp leather tip pop + shaft thud
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(235 + power * 185, t);
    osc.frequency.exponentialRampToValueAtTime(72, t + 0.065);

    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.072);
    osc.connect(gain);
    gain.connect(out);
    osc.start(t);
    osc.stop(t + 0.078);

    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 1850 + power * 950;
      filter.Q.value = 1.6;
      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(vol * 0.62, t);
      nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.042);
      src.connect(filter);
      filter.connect(nGain);
      nGain.connect(out);
      src.start(t);
      src.stop(t + 0.048);
    }
  }

  playBallHit(speed = 400) {
    if (!this._canPlay()) return;
    const now = performance.now();
    if (now - this.lastBallHitAt < 12 && speed < 850) return;
    this.lastBallHitAt = now;

    const norm = Math.max(0.05, Math.min(1, speed / 1200));
    const t = this.ctx.currentTime;
    const out = this._out();

    // Aramith phenolic resin click: crisp transient partials + body resonance on breaks
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc1.type = 'sine';
    osc2.type = 'triangle';
    osc1.frequency.setValueAtTime(2200 + norm * 650, t);
    osc1.frequency.exponentialRampToValueAtTime(920, t + 0.026);
    osc2.frequency.setValueAtTime(3600 + norm * 720, t);
    osc2.frequency.exponentialRampToValueAtTime(1350, t + 0.021);

    gain.gain.setValueAtTime(0.045 + norm * 0.34, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.034);

    osc1.connect(gain);
    osc2.connect(gain);
    gain.connect(out);
    osc1.start(t);
    osc2.start(t);
    osc1.stop(t + 0.038);
    osc2.stop(t + 0.038);
  }

  playRailHit(speed = 300) {
    if (!this._canPlay()) return;
    const now = performance.now();
    if (now - this.lastRailHitAt < 18) return;
    this.lastRailHitAt = now;

    const norm = Math.max(0.05, Math.min(1, speed / 950));
    const t = this.ctx.currentTime;
    const out = this._out();

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(140 + norm * 48, t);
    osc.frequency.exponentialRampToValueAtTime(48, t + 0.078);

    gain.gain.setValueAtTime(0.04 + norm * 0.22, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.082);
    osc.connect(gain);
    gain.connect(out);
    osc.start(t);
    osc.stop(t + 0.088);
  }

  playPocketDrop() {
    if (!this._canPlay()) return;
    const t = this.ctx.currentTime;
    const out = this._out();

    // Soft leather pocket thud + return track rattle
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(185, t);
    osc.frequency.exponentialRampToValueAtTime(58, t + 0.14);
    gain.gain.setValueAtTime(0.24, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    osc.connect(gain);
    gain.connect(out);
    osc.start(t);
    osc.stop(t + 0.17);

    const clink = this.ctx.createOscillator();
    const cGain = this.ctx.createGain();
    clink.type = 'triangle';
    clink.frequency.setValueAtTime(900, t + 0.12);
    clink.frequency.exponentialRampToValueAtTime(660, t + 0.20);
    cGain.gain.setValueAtTime(0.001, t);
    cGain.gain.setValueAtTime(0.10, t + 0.12);
    cGain.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    clink.connect(cGain);
    cGain.connect(out);
    clink.start(t + 0.11);
    clink.stop(t + 0.23);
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
    osc.frequency.setValueAtTime(620, t);
    osc.frequency.exponentialRampToValueAtTime(420, t + 0.025);
    gain.gain.setValueAtTime(0.06, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.03);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(t);
    osc.stop(t + 0.032);
  }
}

export const audio = new SoundEngine();
