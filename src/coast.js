// Na Pali style coastline: a height field of knife-edge ridges and deep flutes.
import { mix, ss, clamp } from './math.js';
import { gridIndex } from './gl.js';

const hash = (n) => {
  const s = Math.sin(n * 127.1) * 43758.5453;
  return s - Math.floor(s);
};
const noise = (x) => {
  const i = Math.floor(x), f = x - i;
  return mix(hash(i), hash(i + 1), f * f * (3 - 2 * f));
};
/** Ridged noise: sharp crests, rounded valleys. */
const ridge = (x) => 1 - Math.abs(noise(x) * 2 - 1);

export function buildCoast() {
  const NL = 620, ND = 46;
  // The coast runs beside us on the beach side, then hooks across the horizon.
  const path = [[-2600, 1750], [-600, 1500], [1100, 1330], [2500, 1080], [3700, 640], [4500, 90], [5000, -520], [5300, -1000]];
  const at = (u) => {
    const s = clamp(u, 0, 0.99999) * (path.length - 1), i = Math.floor(s), t = s - i;
    const g = (k) => path[clamp(k, 0, path.length - 1)];
    const [a, b, c, d] = [g(i - 1), g(i), g(i + 1), g(i + 2)];
    return [0, 1].map((k) => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t ** 3));
  };
  const P = [], C = [];
  for (let i = 0; i < NL; i++) {
    const u = i / (NL - 1), a = at(u), b = at(u + 0.002);
    const tl = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const nx = -(b[1] - a[1]) / tl, nz = (b[0] - a[0]) / tl; // inland normal
    const l = u * 9200;
    const peak = 260 + 980 * ridge(l / 1050 + 3.3) ** 1.6 * (0.55 + 0.45 * noise(l / 400)) + 170 * ridge(l / 260);
    const Hc = peak * ss(1.0, 0.8, u) * (0.75 + 0.45 * ss(0.3, 0.7, u));
    for (let j = 0; j < ND; j++) {
      const d = 820 * (j / (ND - 1)) ** 1.35, dn = d / 820;
      const warp = 40 * noise(l / 300 + dn * 2) * dn;
      const fl = 1 - ridge((l + warp) / 150), f2 = 1 - ridge((l + warp * 1.6) / 52 + 9), f3 = 1 - ridge(l / 21 + dn * 3);
      const flute = fl * 235 + f2 * 85 + f3 * 26;
      const e = Math.max(d - flute * (0.35 + 0.9 * dn) * (1 - 0.55 * dn), 0) / 520;
      // Steep sea cliff, then a concave sweep to the summit ridge.
      const h = Hc * (0.26 * ss(0, 0.05, e) + 0.74 * clamp(e) ** 1.25) * (0.9 + 0.2 * noise(l / 38 + j * 0.7));
      P.push(a[0] + nx * d, h - 3, a[1] + nz * d);
      const fall = fl > 0.72 && hash(Math.floor((l + warp) / 150 + 0.5)) > 0.45 ? ss(0.86, 0.97, fl) * ss(0.02, 0.1, e) * ss(0.62, 0.4, e) : 0;
      C.push(l, 1 - 0.75 * (fl * 0.6 + f2 * 0.4), fall, hash(Math.floor(l / 150)));
    }
  }
  const N = new Float32Array(P.length);
  const v = (i, j, k) => P[(i * ND + j) * 3 + k];
  for (let i = 0; i < NL; i++)
    for (let j = 0; j < ND; j++) {
      const i0 = Math.max(i - 1, 0), i1 = Math.min(i + 1, NL - 1), j0 = Math.max(j - 1, 0), j1 = Math.min(j + 1, ND - 1);
      const A = [0, 1, 2].map((k) => v(i1, j, k) - v(i0, j, k)), B = [0, 1, 2].map((k) => v(i, j1, k) - v(i, j0, k));
      let n = [B[1] * A[2] - B[2] * A[1], B[2] * A[0] - B[0] * A[2], B[0] * A[1] - B[1] * A[0]];
      const s = (n[1] < 0 ? -1 : 1) / (Math.hypot(...n) || 1);
      for (let k = 0; k < 3; k++) N[(i * ND + j) * 3 + k] = n[k] * s;
    }
  return { attrs: [[3, new Float32Array(P)], [3, N], [4, new Float32Array(C)]], index: gridIndex(NL, ND) };
}
