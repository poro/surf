// Procedural surfer and shortboard. Every limb is a tube swept along a spline
// through its joints; joints come from two-bone IK, so poses are just targets.
import { add, sub, mul, mad, dot, cross, norm, len, lerp3, mix, clamp, ss, rotate, TAU } from './math.js';

const SKIN = [0.50, 0.205, 0.10], HAIR = [0.10, 0.045, 0.02];
const SHORTS = [0.95, 0.16, 0.05], TRIM = [0.95, 0.92, 0.85];
const MAXV = 12000, SEG = 14;
const S = 1.12; // slightly heroic scale so the figure reads against the wave

export class BodyMesh {
  constructor() {
    this.pos = new Float32Array(MAXV * 3);
    this.nor = new Float32Array(MAXV * 3);
    this.col = new Float32Array(MAXV * 4);
    this.idx = new Uint32Array(MAXV * 6);
    this.board = boardTemplate();
  }

  /** Fill the buffers for the current surfer state. */
  update(s, time) {
    this.n = 0;
    this.k = 0;
    const F = s.F, U = s.U, L = cross(U, F);
    const wiped = s.state === 'wipe';
    const deck = wiped ? s.tumble.boardPos : mad(s.pos, U, 0.05);
    let bF = F, bU = U;
    if (wiped) {
      const ax = norm([0.5, 0.2, 1]);
      bF = rotate(F, ax, s.tumble.boardAng);
      bU = rotate(U, ax, s.tumble.boardAng);
    }
    this.addBoard(deck, bF, bU, cross(bU, bF));
    this.addSurfer(s, wiped ? s.pos : deck, F, U, L, time, wiped);
  }

  vert(p, n, c, g) {
    const i = this.n++;
    this.pos.set(p, i * 3);
    this.nor.set(n, i * 3);
    this.col[i * 4] = c[0]; this.col[i * 4 + 1] = c[1]; this.col[i * 4 + 2] = c[2]; this.col[i * 4 + 3] = g;
    return i;
  }

  addBoard(o, F, U, L) {
    const b = this.board, base = this.n;
    const tr = (x, y, z) => [F[0] * x + U[0] * y + L[0] * z, F[1] * x + U[1] * y + L[1] * z, F[2] * x + U[2] * y + L[2] * z];
    for (let i = 0; i < b.p.length; i++) this.vert(add(o, tr(...b.p[i])), tr(...b.n[i]), b.c[i], 0.95);
    for (const i of b.i) this.idx[this.k++] = base + i;
  }

  /** Sweep an elliptical tube through pts. r: radii, flat: depth/width ratio. */
  tube(pts, r, color, { flat = 1, side = null, sub: div = 4, gloss = 0.25 } = {}) {
    const n = pts.length, base = this.n, rings = [];
    const cr = (a, b, c, d, t) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
    const at = (arr, i) => arr[clamp(i, 0, n - 1)];
    for (let i = 0; i < n - 1; i++)
      for (let k = 0; k < div + (i === n - 2 ? 1 : 0); k++) {
        const t = k / div, q = [at(pts, i - 1), at(pts, i), at(pts, i + 1), at(pts, i + 2)];
        rings.push({
          p: [0, 1, 2].map((a) => cr(q[0][a], q[1][a], q[2][a], q[3][a], t)),
          r: Math.max(cr(at(r, i - 1), at(r, i), at(r, i + 1), at(r, i + 2), t), 0.004), t: (i + t) / (n - 1),
        });
      }
    // Round both ends with shrinking rings.
    const capped = [], cap = (ring, dir) => [0.97, 0.75, 0.42].map((h, i) => ({ p: mad(ring.p, dir, ring.r * h * 0.8), r: ring.r * [0.25, 0.66, 0.91][i], t: ring.t }));
    const d0 = norm(sub(rings[0].p, rings[1].p)), dn = norm(sub(rings.at(-1).p, rings.at(-2).p));
    capped.push(...cap(rings[0], d0), ...rings, ...cap(rings.at(-1), dn).reverse());
    let ref = side || (Math.abs(dn[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]);
    capped.forEach((g, i) => {
      const a = capped[Math.max(i - 1, 0)], b = capped[Math.min(i + 1, capped.length - 1)];
      const t = norm(sub(b.p, a.p));
      const x = norm(mad(ref, t, -dot(ref, t))), y = cross(t, x);
      if (!side) ref = x;
      const slope = clamp((a.r - b.r) / (len(sub(b.p, a.p)) || 1), -2.5, 2.5);
      for (let j = 0; j <= SEG; j++) {
        const an = (j / SEG) * TAU, c = Math.cos(an), s = Math.sin(an);
        const off = add(mul(x, c * g.r), mul(y, s * g.r * flat));
        const nn = norm(add(add(mul(x, c), mul(y, s / flat)), mul(t, slope)));
        this.vert(add(g.p, off), nn, typeof color === 'function' ? color(g.t, an) : color, gloss);
      }
    });
    const W = SEG + 1;
    for (let i = 0; i < capped.length - 1; i++)
      for (let j = 0; j < SEG; j++) {
        const a = base + i * W + j, b = a + W;
        this.idx[this.k++] = a; this.idx[this.k++] = b; this.idx[this.k++] = a + 1;
        this.idx[this.k++] = a + 1; this.idx[this.k++] = b; this.idx[this.k++] = b + 1;
      }
  }

  addSurfer(s, o, F, U, L, time, wiped) {
    const c = s.crouch, B = s.bodyUp, g = s.grab, reach = s.reach;
    const Bl = norm(mad(L, B, -dot(L, B))), Bf = cross(Bl, B); // body axes: facing the wave
    const deck = (f, l, u) => add(o, mul(add(add(mul(F, f), mul(L, l)), mul(U, u)), S));
    const body = (from, f, l, u) => add(from, mul(add(add(mul(Bf, f), mul(Bl, l)), mul(B, u)), S));
    const flail = (k) => (wiped ? Math.sin(time * 9 + k * 2.1) : 0);
    const sway = Math.sin(time * 2.1) * 0.015;
    const carve = clamp(s.bank / 0.85, -1, 1);

    const footF = deck(0.36 + 0.06 * c, -0.02, 0.085), footB = deck(-0.40 - 0.06 * c, -0.02, 0.085);
    const mid = lerp3(footF, footB, 0.52);
    const pelvis = body(mid, 0.0, -0.13 * c + 0.02, mix(0.80, 0.42, c) + sway);
    const lean = 0.18 + 0.62 * c, fw = 0.16 + 0.12 * c;
    const spine = norm(add(add(mul(B, Math.cos(lean)), mul(Bl, Math.sin(lean))), mul(Bf, fw + 0.12 * carve)));
    const chest = mad(pelvis, spine, 0.36 * S), neck = mad(pelvis, spine, 0.53 * S);
    // Shoulders open toward the direction of travel.
    const tw = 0.55 + 0.35 * carve;
    const across = norm(add(mul(Bf, Math.cos(tw)), mul(Bl, -Math.sin(tw))));
    const sh = norm(mad(across, spine, -dot(across, spine)));
    const front = norm(cross(sh, spine)); // out of the chest
    const chestDir = dot(front, Bl) + dot(front, Bf) > 0 ? front : mul(front, -1);

    // --- Legs ---
    for (const e of [1, -1]) {
      const foot = wiped ? body(pelvis, e * 0.25 + 0.12 * flail(e), 0.2 * flail(e + 3), -0.68) : e > 0 ? footF : footB;
      const hip = add(pelvis, add(mul(Bf, e * 0.095 * S), mul(B, -0.03 * S)));
      const bend = norm(add(add(mul(Bl, 1), mul(Bf, e * mix(0.55, 0.85, c) - (e < 0 ? -0.35 * c : 0))), mul(B, 0.25)));
      const { joint: knee, end } = ik(hip, foot, 0.43 * S, 0.43 * S, bend);
      this.tube([hip, lerp3(hip, knee, 0.45), knee, lerp3(knee, end, 0.35), mad(end, B, 0.03)], [0.088, 0.082, 0.056, 0.058, 0.036].map((r) => r * S), SKIN);
      const kUp = lerp3(hip, knee, 0.84);
      this.tube([mad(hip, B, 0.05), lerp3(hip, knee, 0.35), kUp], [0.108, 0.105, 0.092].map((r) => r * S), (t) => (t > 0.8 ? TRIM : SHORTS), { gloss: 0.08 });
      const toe = wiped ? mad(end, norm(sub(end, knee)), 0.14) : add(end, mul(norm(add(mul(L, 1), mul(F, e > 0 ? 0.55 : 0.15))), 0.17 * S));
      const heel = lerp3(end, toe, -0.35);
      this.tube([mad(heel, U, -0.02), mad(end, U, -0.012), mad(toe, U, -0.03)], [0.034, 0.042, 0.030].map((r) => r * S), SKIN, { flat: 0.8, sub: 3 });
    }

    // --- Torso ---
    this.tube([mad(pelvis, spine, -0.06), mad(pelvis, spine, 0.09)], [0.128 * S, 0.128 * S], SHORTS, { flat: 0.80, side: sh, gloss: 0.08 });
    this.tube(
      [mad(pelvis, spine, 0.02), mad(pelvis, spine, 0.18 * S), mad(chest, chestDir, 0.012), mad(neck, spine, -0.045), mad(neck, spine, 0.02)],
      [0.120, 0.116, 0.158, 0.120, 0.055].map((r) => r * S), SKIN, { flat: 0.68, side: sh, sub: 5 });

    // --- Head: neck, skull, sun-bleached hair streaming back ---
    const look = norm(add(add(mul(Bf, 0.95), mul(Bl, 0.22)), mul(B, -0.05)));
    const headUp = norm(lerp3(spine, B, 0.65));
    const head = add(mad(neck, headUp, 0.155 * S), mul(look, 0.035));
    const hs = norm(cross(headUp, look));
    this.tube([neck, mad(neck, headUp, 0.10)], [0.052 * S, 0.050 * S], SKIN, { sub: 2 });
    this.tube([mad(head, headUp, -0.07), mad(head, headUp, 0.0), mad(head, headUp, 0.055)], [0.060, 0.086, 0.080].map((r) => r * S), SKIN, { side: hs, flat: 1.12, sub: 3 });
    const crown = add(mad(head, headUp, 0.045), mul(look, -0.022));
    this.tube([mad(crown, headUp, -0.055), mad(crown, headUp, 0.02), mad(crown, headUp, 0.05)], [0.083, 0.097, 0.078].map((r) => r * S), HAIR, { side: hs, flat: 1.08, sub: 3, gloss: 0.4 });
    for (let i = -2; i <= 2; i++) {
      const root = add(mad(crown, look, -0.06), mul(hs, i * 0.026));
      const w = Math.sin(time * 11 + i * 1.7) * 0.03;
      this.tube([root, add(mad(root, look, -0.08), mul(headUp, -0.035 + w * 0.3)), add(mad(root, look, -0.125), add(mul(headUp, -0.10 + w * 0.7), mul(hs, i * 0.012)))],
        [0.042, 0.036, 0.012], HAIR, { sub: 2, gloss: 0.4 });
    }

    // --- Arms: balance, drag a hand in the wall, or grab the rail ---
    const air = s.state === 'air' ? 1 : 0;
    for (const e of [1, -1]) {
      const shoulder = add(mad(neck, spine, -0.075 * S), mul(sh, e * 0.165 * S));
      let hand = e > 0
        ? body(neck, mix(0.42, 0.50, c), 0.24 - 0.12 * carve, -0.20 + 0.10 * carve + 0.16 * air + 0.04 * Math.sin(time * 3))
        : body(neck, -0.46 + 0.10 * c, -0.04 - 0.24 * Math.max(carve, 0) + 0.12 * Math.max(-carve, 0), -0.10 + 0.22 * Math.max(-carve, 0) + 0.26 * air + 0.05 * Math.sin(time * 2.6 + 1));
      if (e < 0) hand = lerp3(hand, body(neck, -0.18, 0.46, -0.16 + 0.03 * Math.sin(time * 7)), reach);
      if (e > 0) hand = lerp3(hand, deck(0.14, 0.24, 0.10), g);
      else hand = lerp3(hand, body(neck, -0.42, -0.15, 0.36), g);
      if (wiped) hand = body(neck, e * (0.42 + 0.12 * flail(e)), 0.3 * flail(e + 1), 0.35 + 0.25 * flail(e + 5));
      const bend = norm(add(mul(B, -0.75), add(mul(Bl, -0.35), mul(Bf, e * 0.35))));
      const { joint: elbow, end } = ik(shoulder, hand, 0.29 * S, 0.27 * S, bend);
      this.tube([mad(shoulder, sh, -e * 0.03), lerp3(shoulder, elbow, 0.4), elbow, lerp3(elbow, end, 0.3), end], [0.062, 0.052, 0.040, 0.041, 0.027].map((r) => r * S), SKIN);
      const hd = norm(sub(end, elbow));
      this.tube([mad(end, hd, -0.05), mad(end, hd, 0.05), mad(end, hd, 0.12)], [0.029, 0.041, 0.026].map((r) => r * S), SKIN, { flat: 0.5, sub: 2 });
    }
  }
}

/** Two-bone IK: returns the middle joint and the (possibly clamped) end point. */
function ik(a, target, l1, l2, bend) {
  let d = sub(target, a), L = len(d);
  const dir = mul(d, 1 / (L || 1));
  L = clamp(L, Math.abs(l1 - l2) + 0.02, (l1 + l2) * 0.995);
  const x = (L * L + l1 * l1 - l2 * l2) / (2 * L), h = Math.sqrt(Math.max(l1 * l1 - x * x, 0));
  const perp = norm(mad(bend, dir, -dot(bend, dir)));
  return { joint: mad(mad(a, dir, x), perp, h), end: mad(a, dir, L) };
}

function boardTemplate() {
  const p = [], n = [], c = [], idx = [], NT = 100, NS = 22, LEN = 1.02;
  const half = (t) => 0.262 * Math.pow(Math.max(1 - Math.pow(Math.abs(t * 0.985 + 0.0), t > 0 ? 2.3 : 3.4), 0), t > 0 ? 0.72 : 0.5);
  const rocker = (t) => 0.17 * Math.pow(Math.max(t, 0), 2.6) + 0.045 * t * t;
  const pt = (t, a) => {
    const w = half(t), th = 0.034 * Math.pow(Math.max(1 - t ** 6, 0.02), 0.5);
    const s = Math.sign(Math.sin(a)) * Math.pow(Math.abs(Math.sin(a)), 0.8);
    return [t * LEN, rocker(t) + s * th * (s > 0 ? 0.9 : 1), Math.cos(a) * w];
  };
  for (let i = 0; i <= NT; i++)
    for (let j = 0; j <= NS; j++) {
      const t = -0.999 + (1.998 * i) / NT, a = (j / NS) * TAU, e = 1e-3;
      const P = pt(t, a), dt = sub(pt(Math.min(t + e, 0.9999), a), pt(t - e, a)), da = sub(pt(t, a + 0.02), pt(t, a - 0.02));
      let nn = norm(cross(da, dt));
      if (dot(nn, [0, Math.sin(a), Math.cos(a)]) < 0) nn = mul(nn, -1);
      p.push(P); n.push(nn);
      const deck = Math.sin(a) > 0.05, z = P[2] / 0.262, x = t;
      let col = deck ? [0.95, 0.94, 0.88] : [1.0, 0.62, 0.06];
      if (deck && Math.abs(z) < 0.05) col = [0.35, 0.18, 0.08];                       // stringer
      if (x - Math.abs(z) * 0.35 > 0.42) col = [0.0, 0.55, 0.62];                     // nose spray
      if (x - Math.abs(z) * 0.35 > 0.30 && x - Math.abs(z) * 0.35 <= 0.37) col = [1.0, 0.36, 0.06];
      if (deck && x < -0.52 && x > -0.9 && Math.abs(z) < 0.62) col = [0.06, 0.07, 0.09]; // tail pad
      c.push(col);
    }
  const W = NS + 1;
  for (let i = 0; i < NT; i++) for (let j = 0; j < NS; j++) { const a = i * W + j, b = a + W; idx.push(a, b, a + 1, a + 1, b, b + 1); }
  for (const [x, z, sz] of [[-0.86, 0, 1], [-0.62, 0.17, 0.95], [-0.62, -0.17, 0.95]]) { // thruster fins
    const base = p.length, R = 7;
    for (let i = 0; i <= R; i++) {
      const u = i / R, ch = 0.115 * sz * (1 - u * 0.75), y = -0.02 - 0.125 * sz * u, sweep = -0.10 * u * u;
      for (const k of [0, 1]) { p.push([x + sweep + (k ? -ch : 0) + 0.05, y, z * (1 + 0.12 * u)]); n.push([0, 0, 1]); c.push([0.02, 0.35, 0.42]); }
    }
    for (let i = 0; i < R; i++) { const a = base + i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  }
  return { p, n, c, i: idx };
}
