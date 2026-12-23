// The wave, as a parametric surface P(X, q), evaluated on the CPU for physics.
// src/shaders/wave.js mirrors this file in GLSL: keep the two in sync.
//
// Frame: the origin rides with the wave crest (z) and the breaking point (x).
//   +x  down the line, the way the wave peels and the surfer travels
//   +y  up
//   +z  toward the beach; the face of the wave looks this way
//   X = 0 is where the lip starts to throw; X < 0 is hollow, then whitewater.
//
// Physics baked into the shape:
//   * The back of the wave is a solitary-wave profile, sech^2.
//   * As it shoals, the face morphs from a sinusoidal swell into the elliptical
//     cavity seen in steep overturning waves (Longuet-Higgins 1982, New 1983).
//   * Refraction bends the shoulder seaward, so the crest line is a hyperbola.
//   * The lip is a ballistic sheet. Water leaving the crest horizontally falls
//     as y = Hi - g t^2 / 2, so touchdown takes sqrt(2 H / g) and the open
//     barrel is (peel speed * fall time) long.
//
// The set: every other wave is a smooth swell with exactly the profile this one
// has before it turns hollow, `z` metres away along the direction of travel.
// When the surfer drops off the back, promote() moves the origin to the next
// wave. Both descriptions agree there, so nothing visibly changes; then `lag`
// runs out, the breaking point arrives and the new wave stands up.
import { clamp, mix, ss, norm, cross, dot } from './math.js';

export const G = 9.81;
export const PEEL = 10; // reference peel speed, m/s
export const FLOW = 2.2; // how fast water is drawn up the face, m/s
export const SET = 4; // waves on their way in; older ones are recycled
export const SPACING = 58; // metres between crests
const DRIFT = 11; // how fast waves pass under a surfer who is off the wave, m/s
const LAG = 125; // how far away a new wave starts to break
const LINE = 0.85; // relative height of the unbroken shoulder out in the set
const SHOULDER = 0.08; // and of the wave being ridden, far down the line

/** Swell height down the line: a short shoulder when ridden, a long wall before. */
const line = (tap, X, Xs) => mix(tap, 1, ss(50 + 28 * tap, 8, Xs)) * (1 + 0.9 * tap * ss(90, 260, X));
/** Crest lines. The ridden wave refracts seaward around the reef; the set still
 * swings in from far down the line, which is what makes it visible past the
 * shoulder of the wave in front. `bend` blends from one to the other. */
const reefLine = (X) => (X > 0 ? -6 * (Math.sqrt(1 + (X / 22) ** 2) - 1) : 0);
const setLine = (X) => 70 * ss(40, 290, X);
const crestLine = (X, bend) => mix(setLine(X), reefLine(X), bend);

export class Wave {
  constructor() {
    this.reset(5.4);
  }

  reset(height) {
    this.H0 = height;
    this.targetH = height;
    this.scroll = 0; // world x of the breaking point
    this.speed = PEEL;
    this.time = 0;
    this.number = 1; // which wave of the session this is
    this.lag = 0; // how far behind X = 0 the breaking point still is
    this.tap = SHOULDER;
    this.bend = 1; // how strongly refraction curves the crest line
    this.off = false; // the surfer is behind the wave, between two waves
    this.follow = 0; // speed along the wave to track while off it
    this.near = 0; // metres to the next face while off the wave
    this.flow = FLOW; // speed of the water relative to the wave
    this.flowM = 0; // metres of water that have streamed past
    this.ripple = 0; // phase of the large ripples, in texture units
    this.swellZ = 0;
    this.calm = [8, 12]; // where open-ocean chop starts, behind and in front
    this.shift = 0; // shoreward offset of the world since the last promotion
    this.old = []; // waves that have gone past, dying toward the beach
    this.set = [];
    for (let i = 0; i < SET; i++) this.set.push({ z: -SPACING * 1.2 * (i + 1), lag: LAG, tap: LINE, amp: 1 });
  }

  /** Everything but the current wave, nearest first, as drawn and as felt. */
  get others() { return [...this.set, ...this.old]; }

  /** Barrel length in metres: peel speed * ballistic fall time of the lip. */
  get LP() {
    return PEEL * Math.sqrt((2 * this.H0) / G);
  }

  /** Q-units to metres of water travel along the profile. */
  get Mf() {
    return 0.47 * this.H0;
  }

  step(dt, surferX) {
    this.time += dt;
    this.H0 += (this.targetH - this.H0) * Math.min(1, dt * 0.15);
    // Sections speed up and slow down; a gentle pull keeps the pocket in reach.
    const section = 0.55 * Math.sin(this.time * 0.31) + 0.35 * Math.sin(this.time * 0.83 + 2);
    const target = PEEL + section + clamp((surferX - 4) * 0.13, -1.6, 3);
    this.speed += (target - this.speed) * Math.min(1, dt * 1.5);
    if (this.off) this.speed += (this.follow - this.speed) * Math.min(1, dt * 5);
    this.scroll += this.speed * dt;
    this.stepSet(dt);
  }

  stepSet(dt) {
    const toward = (a, b, rate) => a + (b - a) * Math.min(1, rate * dt);
    // Seen from this crest the water runs seaward; off the wave we see the true
    // speed of the swell, easing as the next face starts to pick the board up.
    this.flow = toward(this.flow, this.off ? 5 + (DRIFT - 5) * ss(0, 20, this.near) : FLOW, this.off ? 2.5 : 1.2);
    this.flowM += this.flow * dt;
    this.ripple = (this.ripple + this.flow * 0.03 * dt) % 1;
    this.swellZ += (7 + this.flow - FLOW) * dt;
    // The breaking point runs in quickly, then settles into its normal peel.
    this.lag = Math.max(0, this.lag - (this.lag * 0.4 + 3) * dt);
    if (!this.off) this.tap = toward(this.tap, SHOULDER, 0.25);
    this.bend = toward(this.bend, this.off ? 0 : 1, this.off ? 1.6 : 0.3);
    this.calm[0] = toward(this.calm[0], this.off ? -this.set[0].z + 8 : 8, 1.4);
    this.calm[1] = toward(this.calm[1], 12, this.off ? 0 : 0.2);
    this.shift = toward(this.shift, 0, 0.16);
    this.set.forEach((w, i) => {
      // Later waves are faster in deep water and close up as they reach the reef.
      if (!this.off) w.z = toward(w.z, -SPACING * (i + 1), 0.06);
      w.amp = toward(w.amp, 1, 0.4);
    });
    for (const w of this.old) {
      w.lag -= 9 * dt;
      w.age += dt;
      w.z += 1.5 * dt;
      w.amp = 1 - ss(9, 20, w.age);
    }
    this.old = this.old.filter((w) => w.amp > 0.01);
  }

  /**
   * The next wave becomes the current one. Returns how far the origin moved, so
   * that everything else living in this frame can move with it.
   */
  promote(X) {
    const next = this.set.shift(), S = -next.z, last = this.set.at(-1).z;
    this.old.unshift({ z: S, lag: this.lag, tap: this.tap, amp: 1, age: 0 });
    this.old.length = Math.min(this.old.length, 2);
    for (const w of this.old.slice(1)) w.z += S;
    this.lag = next.lag;
    this.tap = next.tap;
    for (const w of this.set) w.z += S;
    this.set.push({ z: last + S - SPACING, lag: LAG, tap: LINE, amp: 0 });
    // Keep the water texture and the chop exactly where they were.
    const sh = this.shape(X), jump = Math.PI * this.Mf + S - (1 - sh.k) * sh.W;
    this.flowM -= jump;
    this.ripple = (((this.ripple - jump * 0.055) % 1) + 1) % 1;
    this.swellZ -= S;
    this.calm = [this.calm[0] - S, S + 12];
    this.shift += S;
    this.number++;
    return S;
  }

  /** Smooth profile of another wave: height at d metres shoreward of its crest. */
  hump(X, d, w) {
    if (d < -70 || d > 60) return 0;
    const Xs = X + w.lag, p = -Xs / this.LP, xw = X + this.scroll;
    const wob = 1 + 0.05 * Math.sin(xw * 0.045) + 0.025 * Math.sin(xw * 0.117 + 1.3);
    const H = this.H0 * w.amp * wob * line(w.tap, X, Xs) * mix(1, 0.42, ss(1.9, 4.5, p));
    if (d < 0) return H / Math.cosh(d / (2 * this.H0)) ** 2;
    const toe = 1.7 * H * (1 - 0.55 * ss(26, -6, Xs)) + 0.01;
    if (d < toe) return 0.5 * H * (1 + Math.cos((Math.PI * d) / toe));
    const u = ((d - toe) * Math.PI) / toe;
    return -0.06 * H * ((u * u) / (1 + u * u)) * Math.exp(-0.15 * u);
  }

  /** Height added to the current wave at z, measured from its bent crest line. */
  sea(X, z) {
    const zs = z + crestLine(X, this.bend) - setLine(X);
    let y = 0;
    for (const w of this.set) y += this.hump(X, zs - w.z, w);
    for (const w of this.old) y += this.hump(X, zs - w.z, w);
    const m = z < 0 ? ss(this.calm[0], this.calm[0] + 60, -z) : ss(this.calm[1], this.calm[1] + 30, z);
    if (m > 0) {
      const zm = z + this.swellZ, xw = X + this.scroll;
      y += m * (0.42 * Math.sin(zm * 0.085 + xw * 0.012) + 0.17 * Math.sin(zm * 0.19 - xw * 0.05 + 1.7) + 0.08 * Math.sin(zm * 0.33 + xw * 0.11 + 4));
    }
    return y;
  }

  /** Crest line of another wave. */
  crestZ(X, w) { return w.z + setLine(X); }

  /** Highest water at a point, lip included: used to keep things out of it. */
  top(X, z) {
    const sh = this.shape(X), d = z - sh.bend, toe = (1 - sh.k) * sh.W;
    if (d <= 0) return sh.H / Math.cosh(d / (2 * this.H0)) ** 2 + this.sea(X, d);
    const r = d / sh.D;
    if (r < sh.rT) return sh.Hi * (1 - r * r) + sh.th;
    return d < toe ? 0.5 * sh.Hi * (1 + Math.cos((Math.PI * d) / toe)) : this.sea(X, d);
  }

  /** Cross-section parameters at distance X from the breaking point. */
  shape(X) {
    const H0 = this.H0, xw = X + this.scroll, Xs = X + this.lag, p = -Xs / this.LP;
    const wob = 1 + 0.05 * Math.sin(xw * 0.045) + 0.025 * Math.sin(xw * 0.117 + 1.3);
    const H = H0 * wob * line(this.tap, X, Xs) * mix(1, 0.42, ss(1.9, 4.5, p));
    const k = ss(26, -6, Xs);
    const th = H * (0.075 * ss(0, 0.8, p) + 0.5 * ss(1.9, 3.2, p));
    const Hi = H - th, a = 0.42 * Hi, W = 1.7 * H;
    return { p, H, k, th, Hi, a, W, rT: clamp(p), bend: crestLine(X, this.bend), D: 0.8 * Hi + 1.6 * th, R: ((1 - k) * W) / Math.PI + k * a };
  }

  /** q <= 0: water in front. 0..PI: the face, toe to crest. Above PI: the back. */
  point(X, q, sh = this.shape(X)) {
    const toe = (1 - sh.k) * sh.W;
    if (q < 0) {
      const u = -q, z = toe + u * sh.R;
      return [X, -0.06 * sh.H * ((u * u) / (1 + u * u)) * Math.exp(-0.15 * u) + this.sea(X, z), sh.bend + z];
    }
    if (q > Math.PI) {
      const w = (q - Math.PI) * this.Mf;
      return [X, sh.H / Math.cosh(w / (2 * this.H0)) ** 2 + this.sea(X, -w), sh.bend - w];
    }
    return [X, 0.5 * sh.Hi * (1 - Math.cos(q)), sh.bend + toe * (1 - q / Math.PI) - sh.k * sh.a * Math.sin(q)];
  }

  /**
   * Orthonormal frame on the surface: e1 (along the wave), ts (up the face),
   * n (out of the water) plus the metric terms that turn a tangent velocity
   * into rates of change of X and q.
   */
  frame(X, q) {
    const sh = this.shape(X), h = 0.02;
    const pos = this.point(X, q, sh);
    const a = this.point(X, q - h, sh), b = this.point(X, q + h, sh);
    const c = this.point(X - 0.1, q), d = this.point(X + 0.1, q);
    const Pq = [0, (b[1] - a[1]) / (2 * h), (b[2] - a[2]) / (2 * h)];
    const PX = [1, (d[1] - c[1]) / 0.2, (d[2] - c[2]) / 0.2];
    const lq = Math.max(Math.hypot(Pq[1], Pq[2]), 0.3);
    const ts = norm(Pq);
    const skew = dot(PX, ts);
    const perp = [PX[0], PX[1] - ts[1] * skew, PX[2] - ts[2] * skew];
    const e1 = norm(perp);
    return { sh, pos, ts, e1, n: cross(e1, ts), lq, skew, lx: Math.hypot(...perp) };
  }

  /** Surface parameter of a point `z` from the crest line, on either side. */
  param(X, z) {
    if (z < 0) return Math.PI - z / this.Mf;
    const sh = this.shape(X), toe = (1 - sh.k) * sh.W;
    return z > toe ? -(z - toe) / sh.R : Math.PI * (1 - z / toe);
  }

  /** Nearest surface parameter to a point, with signed height above the water. */
  project(P) {
    const sh = this.shape(P[0]);
    let best = 1e9, bq = 0;
    const scan = (lo, hi, n) => {
      for (let i = 0; i <= n; i++) {
        const q = lo + ((hi - lo) * i) / n, s = this.point(P[0], q, sh);
        const d = (s[1] - P[1]) ** 2 + (s[2] - P[2]) ** 2;
        if (d < best) { best = d; bq = q; }
      }
    };
    scan(-8, Math.PI, 56);
    scan(Math.max(-8, bq - 0.2), Math.min(Math.PI, bq + 0.2), 20);
    const f = this.frame(P[0], bq);
    return { q: bq, f, dist: dot([0, P[1] - f.pos[1], P[2] - f.pos[2]], f.n) };
  }
}
