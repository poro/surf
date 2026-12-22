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
import { clamp, mix, ss, norm, cross, dot } from './math.js';

export const G = 9.81;
export const PEEL = 10; // reference peel speed, m/s
export const FLOW = 2.2; // how fast water is drawn up the face, m/s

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
  }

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
    this.scroll += this.speed * dt;
  }

  /** Cross-section parameters at distance X from the breaking point. */
  shape(X) {
    const H0 = this.H0, xw = X + this.scroll, p = -X / this.LP;
    const wob = 1 + 0.05 * Math.sin(xw * 0.045) + 0.025 * Math.sin(xw * 0.117 + 1.3);
    const H = H0 * wob * mix(0.42, 1, ss(75, 8, X)) * mix(1, 0.42, ss(1.9, 4.5, p));
    const k = ss(26, -6, X);
    const th = H * (0.075 * ss(0, 0.8, p) + 0.5 * ss(1.9, 3.2, p));
    const Hi = H - th, a = 0.42 * Hi, W = 1.7 * H;
    return { p, H, k, th, Hi, a, W, rT: clamp(p), bend: X > 0 ? -6 * (Math.sqrt(1 + (X / 22) ** 2) - 1) : 0, D: 0.8 * Hi + 1.6 * th, R: ((1 - k) * W) / Math.PI + k * a };
  }

  /** q <= 0: flat water in front. 0..PI: the face, from toe to crest. */
  point(X, q, sh = this.shape(X)) {
    const toe = (1 - sh.k) * sh.W;
    if (q < 0) {
      const u = -q;
      return [X, -0.06 * sh.H * ((u * u) / (1 + u * u)) * Math.exp(-0.08 * u), sh.bend + toe + u * sh.R];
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
