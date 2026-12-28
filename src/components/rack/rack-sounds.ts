/**
 * Rack sound effects, synthesised with Web Audio so there is nothing to download.
 * `hover`: a fingertip brushing a pack, kept very quiet because it repeats.
 * `pull`: a paper pouch rustling off a wooden shelf. `drop`: it landing in the basket.
 */
const MUTE_KEY = 'rack-muted';

export class RackSounds {
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private lastHover = 0;
  muted = false;
  onReadyChange: ((ready: boolean) => void) | null = null;

  constructor() {
    try {
      this.muted = localStorage.getItem(MUTE_KEY) === '1';
    } catch {
      // Storage blocked: keep the default
    }
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    try {
      localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
    } catch {}
  }

  /** True once the browser is actually letting us play. */
  get ready() {
    return this.ctx?.state === 'running';
  }

  /**
   * Browsers keep audio suspended until the visitor clicks, taps or presses a
   * key. Safe to call any time: it starts at once if that already happened, and
   * should be called again from each such gesture until `ready`.
   */
  unlock() {
    if (this.muted) return;
    try {
      if (!this.ctx) {
        this.ctx = new AudioContext();
        this.out = this.ctx.createGain();
        this.out.gain.value = 0.55;
        this.out.connect(this.ctx.destination);
        this.ctx.onstatechange = () => this.onReadyChange?.(this.ready);
      }
      if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => {});
      this.onReadyChange?.(this.ready);
    } catch {
      // No audio available: the rack works the same without it
    }
  }

  hover() {
    const now = performance.now();
    if (now - this.lastHover < 110) return; // sweeping across the shelf
    this.lastHover = now;
    this.play((ctx, out, t) => {
      this.rustle(ctx, out, t, 0.13, 0.2);
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.frequency.value = 520 + Math.random() * 60;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.045, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
      osc.connect(g).connect(out);
      osc.start(t);
      osc.stop(t + 0.13);
    }, 200);
  }

  pull() {
    this.play((ctx, out, t) => {
      this.noise(ctx, out, t, 0.2, 0.1, 'bandpass', 420, 1.1); // sliding on wood
      this.rustle(ctx, out, t + 0.02, 0.3, 0.55);
    });
  }

  drop() {
    this.play((ctx, out, t) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.frequency.setValueAtTime(150, t);
      osc.frequency.exponentialRampToValueAtTime(62, t + 0.12);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.5, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
      osc.connect(g).connect(out);
      osc.start(t);
      osc.stop(t + 0.22);
      this.noise(ctx, out, t, 0.09, 0.28, 'lowpass', 700, 0.6);
      this.rustle(ctx, out, t + 0.02, 0.2, 0.3);
    });
  }

  dispose() {
    this.onReadyChange = null;
    void this.ctx?.close().catch(() => {});
    this.ctx = this.out = null;
  }

  /**
   * Audio takes a moment to start after the first click, so wait for it instead
   * of dropping that first sound. `patience` stops a stale one playing late.
   */
  private play(build: (ctx: AudioContext, out: GainNode, t: number) => void, patience = 800) {
    const { ctx, out } = this;
    if (this.muted || !ctx || !out) return;
    const start = () => build(ctx, out, ctx.currentTime + 0.005);
    if (ctx.state === 'running') return start();
    const asked = performance.now();
    ctx
      .resume()
      .then(() => {
        if (!this.muted && this.ctx === ctx && performance.now() - asked < patience) start();
      })
      .catch(() => {});
  }

  private noise(
    ctx: AudioContext, out: AudioNode, t: number, seconds: number, level: number,
    type: BiquadFilterType, frequency: number, q: number
  ) {
    const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * seconds), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.sin((Math.PI * i) / data.length);
    }
    this.source(ctx, out, buffer, t, level, type, frequency, q);
  }

  /** Paper crinkle: dozens of tiny, randomly timed noise bursts. */
  private rustle(ctx: AudioContext, out: AudioNode, t: number, seconds: number, level: number) {
    const rate = ctx.sampleRate;
    const buffer = ctx.createBuffer(1, Math.ceil(rate * seconds), rate);
    const data = buffer.getChannelData(0);
    for (let n = 0; n < 46; n++) {
      const at = Math.pow(Math.random(), 1.4) * 0.9 * data.length;
      const length = rate * (0.003 + Math.random() * 0.014);
      const loud = (0.25 + Math.random() * 0.75) * (1 - at / data.length);
      for (let i = 0; i < length && at + i < data.length; i++) {
        data[Math.floor(at) + i] += (Math.random() * 2 - 1) * loud * Math.exp((-5 * i) / length);
      }
    }
    // A slightly different pitch each time keeps repeats from sounding robotic
    this.source(ctx, out, buffer, t, level, 'bandpass', 3000 + Math.random() * 1200, 0.6);
  }

  private source(
    ctx: AudioContext, out: AudioNode, buffer: AudioBuffer, t: number, level: number,
    type: BiquadFilterType, frequency: number, q: number
  ) {
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    filter.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.value = level;
    src.connect(filter).connect(gain).connect(out);
    src.start(t);
  }
}
