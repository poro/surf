// Chase camera. Three rigs (open face, inside the barrel, airborne) blended
// smoothly; positions are solved against the wave so the lens stays dry.
import { mix, ss, clamp, ease, lerp3, norm, sub, cross, rotate } from './math.js';

export class Camera {
  constructor() {
    this.eye = [0, 3, 9];
    this.look = [12, 2, 0];
    this.inside = 0;
    this.shake = 0;
    this.roll = 0;
    this.fov = 1.05;
    this.orbit = 0;
  }

  targets(s, wave, title, time) {
    const X = s.pos[0], [, y, z] = s.pos, air = s.state === 'air' ? 1 : 0;
    // Open face: behind and shoreward, clear of the falling lip.
    const cx = X - 6.6, sh = wave.shape(cx);
    const lip = sh.p > 0 ? sh.D * sh.rT + 1.5 : -9;
    const out = [cx, Math.max(mix(1.55, y + 0.55, 0.42), 1.25) + air * 0.2, Math.max(z + 3.6, lip, 2.2)];
    const outLook = [X + 2.6, mix(y, 1.7, 0.30) + 0.75 + air * 0.35, z - 0.35];
    // Inside: tucked in the tube behind the surfer, looking out at the light.
    const bx = X - 3.9, sb = wave.shape(bx);
    const inn = [bx, clamp(sb.Hi * 0.40, 0.75, 2.1), clamp(z + 0.75, -sb.a * 0.35, Math.max(sb.D * 0.42, 0.3))];
    const inLook = [X + 3.5, mix(y + 0.75, sb.Hi * 0.42, 0.4), z * 0.6 + 0.35];
    const k = this.inside;
    let eye = lerp3(out, inn, k), look = lerp3(outLook, inLook, k);
    if (title) {
      const a = time * 0.11;
      eye = [X - 7.5 + 2.0 * Math.sin(a), 1.7 + 0.7 * Math.sin(a * 1.7), Math.max(eye[2] + 1.2 + 1.2 * Math.cos(a), 5)];
      if (k > 0.02) eye = lerp3(eye, inn, k);
    }
    return { eye, look };
  }

  snap(s, wave) {
    this.inside = 0;
    Object.assign(this, this.targets(s, wave, false, 0));
  }

  step(dt, s, wave, title, time) {
    const under = s.state === 'ride' && s.f.sh.p > 0.30 && s.f.pos[2] < s.f.sh.D * s.f.sh.rT;
    this.inside += ((under ? 1 : 0) - this.inside) * ease(under ? 3.2 : 2.4, dt);
    const t = this.targets(s, wave, title, time), wiped = s.state === 'wipe';
    if (wiped) { t.eye[2] = Math.max(t.eye[2], 6); t.eye[1] = Math.max(t.eye[1], 2.4); }
    this.eye = lerp3(this.eye, t.eye, ease(wiped ? 1.6 : 4.6, dt));
    this.look = lerp3(this.look, t.look, ease(wiped ? 3 : 7.5, dt));
    this.eye[1] = Math.max(this.eye[1], 0.7);
    this.shake *= Math.exp(-3.2 * dt);
    const v = s.speed;
    this.fov += (1.02 + 0.17 * ss(9, 17, v) + 0.16 * this.inside - this.fov) * ease(3, dt);
    const bank = s.state === 'ride' ? -s.dpsi * 0.022 : 0;
    this.roll += (bank - this.roll) * ease(4, dt);
  }

  basis(time) {
    const k = this.shake;
    const j = (a) => k * 0.10 * (Math.sin(time * 47 + a) + Math.sin(time * 31 + a * 2.3));
    const eye = [this.eye[0] + j(0), this.eye[1] + j(1), this.eye[2] + j(2)];
    const fwd = norm(sub(this.look, eye));
    let right = norm(cross(fwd, [0, 1, 0]));
    right = rotate(right, fwd, this.roll + j(4) * 0.25);
    return { eye, fwd, right, up: cross(right, fwd) };
  }
}
