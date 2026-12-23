// Every sound is synthesised: filtered noise for water, sine partials for chimes.
import { clamp, rand } from './math.js';

export class Audio {
  constructor() {
    this.muted = false;
    this.ctx = null;
  }

  /** Browsers only allow audio after a gesture, so this runs on first input. */
  start() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const c = (this.ctx = new AC());
    this.master = c.createGain();
    this.master.gain.value = 0;
    const comp = c.createDynamicsCompressor();
    this.master.connect(comp).connect(c.destination);

    const make = (brown) => {
      const n = c.sampleRate * 4, buf = c.createBuffer(2, n, c.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = buf.getChannelData(ch);
        let l = 0;
        for (let i = 0; i < n; i++) {
          const w = Math.random() * 2 - 1;
          l = (l + 0.02 * w) / 1.02;
          d[i] = brown ? l * 3.5 : w;
        }
        for (let i = 0; i < 2000; i++) d[i] = d[i] * (i / 2000) + d[n - 2000 + i] * (1 - i / 2000); // seamless loop
      }
      return buf;
    };
    this.white = make(false);
    this.brown = make(true);
    const layer = (buf, type, freq, q) => {
      const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
      s.buffer = buf;
      s.loop = true;
      s.loopEnd = 4 - 2000 / c.sampleRate;
      f.type = type; f.frequency.value = freq; f.Q.value = q;
      g.gain.value = 0;
      s.connect(f).connect(g).connect(this.master);
      s.start(0, rand(0, 3));
      return { f, g };
    };
    this.roar = layer(this.brown, 'lowpass', 420, 0.4);
    this.crash = layer(this.white, 'bandpass', 900, 0.35);
    this.hiss = layer(this.white, 'highpass', 3200, 0.3);
    this.tube = layer(this.brown, 'bandpass', 190, 2.2);
    this.setMuted(this.muted);
  }

  setMuted(m) {
    this.muted = m;
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.8, this.ctx.currentTime, 0.08);
  }

  update(s, wave) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, set = (p, v) => p.setTargetAtTime(v, t, 0.12);
    const near = clamp(1 - (s.X + wave.lag + 4) / 34) * (wave.off ? 0.6 : 1), sp = clamp(s.speed / 16), ride = s.state === 'ride' ? 1 : s.state === 'glide' ? 0.6 : 0;
    const swell = 0.85 + 0.15 * Math.sin(wave.time * 0.7);
    set(this.roar.g.gain, (0.30 + 0.5 * near) * swell);
    set(this.roar.f.frequency, 260 + 520 * near);
    set(this.crash.g.gain, (0.02 + 0.075 * near * near) * swell);
    set(this.hiss.g.gain, ride * (0.012 + 0.03 * sp * sp + 0.10 * s.spray));
    set(this.hiss.f.frequency, 4200 - 1900 * s.spray);
    set(this.tube.g.gain, s.shade * 1.5);
    set(this.tube.f.frequency, 170 + 60 * Math.sin(wave.time * 1.3));
  }

  splash(power = 1, freq = 1400) {
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = this.white;
    f.type = 'bandpass'; f.Q.value = 0.5;
    f.frequency.setValueAtTime(freq * 1.8, t);
    f.frequency.exponentialRampToValueAtTime(freq * 0.4, t + 0.5 + power * 0.4);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.34 * power, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.4 + power * 0.8);
    s.connect(f).connect(g).connect(this.master);
    s.start(t, rand(0, 2), 1.6);
  }

  boom() {
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime, o = c.createOscillator(), g = c.createGain();
    o.frequency.setValueAtTime(95, t);
    o.frequency.exponentialRampToValueAtTime(28, t + 0.9);
    g.gain.setValueAtTime(0.7, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 1.1);
    o.connect(g).connect(this.master);
    o.start(t); o.stop(t + 1.2);
    this.splash(1.7, 700);
  }

  /** Marimba-like pentatonic pluck that climbs with the combo. */
  chime(step = 0) {
    if (!this.ctx) return;
    const c = this.ctx, scale = [0, 2, 4, 7, 9];
    [0, 2].forEach((off, k) => {
      const n = step + off, semi = scale[n % 5] + 12 * Math.floor(n / 5), t = c.currentTime + k * 0.075;
      [[1, 0.13], [3.9, 0.03]].forEach(([h, a]) => {
        const o = c.createOscillator(), g = c.createGain();
        o.frequency.value = 392 * Math.pow(2, Math.min(semi, 26) / 12) * h;
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(a, t + 0.005);
        g.gain.exponentialRampToValueAtTime(0.0005, t + 0.5 / h + 0.1);
        o.connect(g).connect(this.master);
        o.start(t); o.stop(t + 0.7);
      });
    });
  }
}
