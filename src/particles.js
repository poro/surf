// CPU particle spray plus the foam wake ribbon.
import { G, FLOW } from './wave.js';
import { rand, clamp, add, mul, mad, cross, norm, ss } from './math.js';

export class Spray {
  constructor(max) {
    this.max = max;
    this.pos = new Float32Array(max * 3);
    this.sty = new Float32Array(max * 4);
    this.d = new Float32Array(max * 9); // vx vy vz age life size grow alpha kind
    this.seed = Float32Array.from({ length: max }, () => Math.random());
    this.n = 0;
    this.carry = {};
  }

  /** kind 0: droplet, 1: mist. Velocities are in the world, not the wave frame. */
  emit(p, v, life, size, kind = 0, alpha = 1, grow = 0) {
    let i = this.n;
    if (i >= this.max) i = (Math.random() * this.max) | 0;
    else this.n++;
    this.pos.set(p, i * 3);
    this.d.set([v[0], v[1], v[2], 0, life, size, grow, alpha, kind], i * 9);
  }

  /** Follow the origin to the next wave. */
  shift(z) { for (let i = 0; i < this.n; i++) this.pos[i * 3 + 2] += z; }

  /** Emit `rate` per second, carrying fractions between frames. */
  rate(key, rate, dt, fn) {
    let c = (this.carry[key] || 0) + rate * dt;
    while (c >= 1) { fn(); c--; }
    this.carry[key] = c;
  }

  burst(p, v, n, spread, size = 0.05, up = 0) {
    n = Math.round(n * (this.max / 6000));
    for (let i = 0; i < n; i++) {
      const s = Math.pow(Math.random(), 0.6) * spread, mist = Math.random() < 0.22;
      const a = rand(0, Math.PI * 2), z = rand(-1, 1), r = Math.sqrt(1 - z * z);
      const k = rand(0.35, 1.1);
      this.emit(mad(p, [Math.cos(a) * r, z, Math.sin(a) * r], rand(0, 0.3)),
        [v[0] * k + Math.cos(a) * r * s, v[1] * k + Math.abs(z) * s + up * Math.random(), v[2] * k + Math.sin(a) * r * s],
        mist ? rand(0.7, 1.7) : rand(0.5, 1.4), mist ? rand(0.35, 0.8) : size * (0.25 + 1.4 * Math.random() ** 2.2), mist ? 1 : 0, mist ? 0.16 : 0.95, mist ? 1.8 : 0);
    }
  }

  step(dt, wave) {
    const { pos, d, sty, seed } = this;
    for (let i = 0; i < this.n; i++) {
      const k = i * 9, j = i * 3;
      const age = (d[k + 3] += dt);
      if (age > d[k + 4] || pos[j + 1] < -0.5) {
        const l = --this.n;
        if (l !== i) {
          pos.copyWithin(j, l * 3, l * 3 + 3);
          d.copyWithin(k, l * 9, l * 9 + 9);
          const t = seed[i]; seed[i] = seed[l]; seed[l] = t;
        }
        i--;
        continue;
      }
      const mist = d[k + 8] > 0.5, drag = mist ? 1.9 : 0.35, e = Math.exp(-drag * dt);
      // Offshore trade wind blows from the beach into the face of the wave.
      d[k] = d[k] * e;
      d[k + 1] = (d[k + 1] - (mist ? 1.3 : G) * dt) * e;
      d[k + 2] = -4.5 + (d[k + 2] + 4.5) * e;
      pos[j] += (d[k] - wave.speed) * dt;
      pos[j + 1] += d[k + 1] * dt;
      pos[j + 2] += d[k + 2] * dt - (wave.flow - FLOW) * dt;
      const u = age / d[k + 4];
      sty[i * 4] = d[k + 5] + d[k + 6] * age;
      sty[i * 4 + 1] = d[k + 7] * (1 - u * u) * clamp(age * 14);
      // Mist sinking into the back of the wave thins out instead of being cut off.
      if (mist && pos[j + 2] < 0) sty[i * 4 + 1] *= ss(0.45, 1.2, (pos[j + 1] - wave.top(pos[j], pos[j + 2])) / sty[i * 4]);
      sty[i * 4 + 2] = d[k + 8];
      sty[i * 4 + 3] = seed[i];
    }
  }

  /** Spray the wave itself makes: spindrift, lip impact, whitewater, spit. */
  ambient(dt, wave, quality) {
    const LP = wave.LP, vz = wave.speed, lag = wave.lag; // X below is measured from the breaking point
    // Wind tears feathers off the crests still on their way in.
    this.rate('set', 70 * quality, dt, () => {
      const w = wave.set[(Math.random() ** 1.6 * 3) | 0], X = rand(-20, 90), h = wave.hump(X, 0, w);
      this.emit([X, h * rand(0.96, 1.03), wave.crestZ(X, w)], [vz * rand(0.1, 0.5), rand(0.8, 2.6), rand(-7, -2)],
        rand(0.7, 1.8), rand(0.35, 0.9), 1, 0.2 * w.amp, 1.3);
    });
    this.rate('drift', 190 * quality, dt, () => {
      const X = rand(-LP * 0.6, 16) - lag, sh = wave.shape(X);
      this.emit([X, sh.H * rand(0.97, 1.04), rand(-0.5, 0.3)], [vz * rand(0.2, 0.7), rand(0.6, 3.2), rand(-7, -2)],
        rand(0.6, 1.7), Math.random() < 0.5 ? rand(0.3, 0.7) : rand(0.015, 0.05), Math.random() < 0.5 ? 1 : 0, 0.24 + 0.4 * (Math.random() < 0.3), 1.2);
    });
    this.rate('tip', 260 * quality, dt, () => {
      const X = rand(-LP, -0.8) - lag, sh = wave.shape(X), r = sh.rT;
      this.emit([X, sh.Hi * (1 - r * r), sh.D * r], [vz * 0.55 + rand(-1, 1), -G * 0.5 * r + rand(-0.5, 2), sh.D * 0.9 + rand(-1, 1.5)],
        rand(0.25, 0.8), rand(0.02, 0.075), 0, 0.95);
    });
    this.rate('impact', 460 * quality, dt, () => {
      const X0 = -LP * rand(0.94, 1.7), X = X0 - lag, sh = wave.shape(X), mist = Math.random() < 0.34;
      const e = Math.max(1.5 - (-X0 / LP - 0.9), 0.4);
      this.emit([X, rand(0, 0.6), sh.D + rand(-0.4, 1)], [vz * 0.6 + rand(-2, 2), rand(1.5, 8) * e, rand(-0.5, 5) * e],
        mist ? rand(0.7, 1.6) : rand(0.5, 1.2), mist ? rand(0.6, 1.3) : rand(0.03, 0.11), mist ? 1 : 0, mist ? 0.30 : 0.95, mist ? 1.7 : 0);
    });
    this.rate('white', 190 * quality, dt, () => {
      const X = -LP * rand(1.5, 4.2) - lag, sh = wave.shape(X), mist = Math.random() < 0.5;
      this.emit([X, sh.H * rand(0.5, 1), rand(-1, sh.D)], [vz * 0.6 + rand(-2, 2), rand(1, 6), rand(-1, 3)],
        rand(0.6, 1.5), mist ? rand(0.7, 1.5) : rand(0.03, 0.1), mist ? 1 : 0, mist ? 0.26 : 0.9, mist ? 1.5 : 0);
    });
  }

  /** Rail spray: a fan of water torn off the outside of the turn. */
  carve(dt, s, wave, quality) {
    if (s.state !== 'ride' && s.state !== 'glide') return;
    const f = s.f, L = cross(s.U, s.F), v = s.speed, out = -Math.sign(s.dpsi);
    const world = (a, b, c) => add(add(mul(s.F, a), mul(L, b)), mul(f.n, c));
    this.rate('rail', (50 + 2500 * s.spray) * quality, dt, () => {
      const pw = 0.25 + s.spray, mist = Math.random() < 0.07 * pw;
      const p = add(s.pos, world(rand(-0.95, 0.1), out * 0.2, 0.05));
      const V = add(world(v * rand(0.1, 0.5), out * rand(1, 8) * pw, rand(0.8, 5.2) * pw), [0, rand(0, 1.8) * s.spray, 0]);
      this.emit(p, V, mist ? rand(0.4, 1) : rand(0.35, 1.05), mist ? rand(0.3, 0.8) : 0.010 + 0.05 * Math.random() ** 2.5, mist ? 1 : 0, mist ? 0.13 : 0.92, mist ? 1.3 : 0);
    });
    // Water parting around the nose at speed.
    this.rate('nose', 90 * ss(5, 13, v) * quality, dt, () => {
      const e = Math.random() < 0.5 ? 1 : -1;
      this.emit(add(s.pos, world(rand(0.1, 0.5), e * 0.24, 0.02)), world(v * 0.45, e * rand(0.8, 2.6), rand(0.3, 1.6)), rand(0.2, 0.5), rand(0.012, 0.035), 0, 0.8);
    });
  }

  /** The barrel exhales: compressed air blasts mist out past the surfer. */
  spit(wave) {
    for (let i = 0; i < 130 * (this.max / 6000); i++) {
      const X = -wave.LP * rand(0.5, 1.2);
      this.emit([X, rand(0.6, 2.6), rand(-0.8, 1.6)], [rand(16, 30), rand(-0.5, 2), rand(2, 9)], rand(0.6, 1.5), rand(0.4, 0.9), 1, 0.24, 2.2);
    }
  }
}

const TRAIL = 130, ACROSS = 5;
export class Wake {
  constructor() {
    this.pts = [];
    this.pos = new Float32Array(TRAIL * ACROSS * 3);
    this.att = new Float32Array(TRAIL * ACROSS * 4);
    this.dist = 0;
    this.count = 0;
  }
  clear() { this.pts.length = 0; }
  /** Keep the trail on the same water when the next wave takes over the frame. */
  shift(S, wave) {
    this.pts = this.pts.filter((p) => p.q > Math.PI);
    for (const p of this.pts) p.q = wave.param(p.x - wave.scroll, S - (p.q - Math.PI) * wave.Mf);
  }

  step(dt, s, wave) {
    for (const p of this.pts) {
      p.age += dt;
      p.q += (wave.flow / (p.q < 0 ? 0.5 * wave.H0 : wave.Mf)) * dt; // foam is carried up the face with the water
    }
    while (this.pts.length && (this.pts.at(-1).age > 5 || this.pts.length > TRAIL)) this.pts.pop();
    const xw = s.X + wave.scroll, head = this.pts[0], on = s.state === 'ride' ? 1 : s.state === 'glide' ? 0.8 : 0;
    // Lifting off or touching down leaves a gap in the ribbon, not a streak.
    const gap = head && Math.hypot(xw - head.x, (s.q - head.q) * wave.Mf) > 1.5;
    if (gap) this.pts.unshift({ x: head.x, q: head.q, age: head.age, str: 0, d: this.dist, w: head.w });
    if (!head || Math.hypot(xw - head.x, (s.q - head.q) * wave.Mf) > 0.32) {
      if (!on && !(head && head.str)) return;
      this.dist += 0.32;
      this.pts.unshift({ x: xw, q: s.state === 'ride' ? Math.min(s.q, 3.1) : s.q, age: 0, str: gap ? 0 : on * (0.62 + 0.5 * s.spray), d: this.dist, w: 0.24 + 0.22 * s.spray });
    }
  }

  /** Lay the ribbon onto the current wave surface. */
  build(wave) {
    const P = this.pts;
    let n = 0;
    for (let i = 0; i < P.length && n < TRAIL; i++, n++) {
      const p = P[i], a = P[Math.max(i - 1, 0)], b = P[Math.min(i + 1, P.length - 1)];
      const X = p.x - wave.scroll, sh = wave.shape(X), lq = Math.max(sh.R, 0.6);
      let dx = a.x - b.x, dq = (a.q - b.q) * wave.Mf;
      const l = Math.hypot(dx, dq) || 1;
      dx /= l; dq /= l;
      const w = p.w + 0.42 * (1 - Math.exp(-p.age * 1.3));
      const back = p.q > Math.PI + 0.1, hidden = (p.q > 3.05 && !back) || sh.p > 1.9 ? 0 : 1;
      for (let k = 0; k < ACROSS; k++) {
        const c = (k / (ACROSS - 1)) * 2 - 1;
        const f = wave.frame(X - dq * c * w, back ? Math.max(p.q + (dx * c * w) / wave.Mf, 3.2) : Math.min(p.q + (dx * c * w) / lq, 3.1));
        const o = (n * ACROSS + k);
        this.pos.set(mad(f.pos, f.n, 0.035), o * 3);
        this.att.set([c, p.d, p.str * hidden, p.age], o * 4);
      }
    }
    this.count = n;
  }
}
export const WAKE_SIZE = { TRAIL, ACROSS };
