// A simple surfer AI: powers the title screen, `?demo` mode and physics tests.
import { clamp } from './math.js';
const PI = Math.PI;

export class Autopilot {
  constructor() {
    this.reset();
  }
  reset() {
    this.mode = 'pump';
    this.t = 0;
    this.up = false;
    this.n = 0;
    this.spin = 1;
  }
  set(mode) {
    this.mode = mode;
    this.t = 0;
  }
  /** Returns the same input record a human produces. */
  control(s, dt) {
    const o = { steer: 0, pump: false, stall: false, pop: false };
    this.t += dt;
    if (s.state === 'wipe') { this.reset(); return o; }
    if (s.state === 'air') {
      // Commit to a full rotation only if there is time to finish it.
      if (s.over) { this.set('pump'); this.n = 0; o.pump = s.vel[1] > 0; return o; }
      const target = this.big ? 2 * PI * this.spin : 0;
      if (Math.abs(target - s.spin) > 1.2 && this.big) o.steer = this.spin;
      o.stall = s.airT > 0.25 && s.airT < 0.8;
      this.set('over');
      this.n = 0;
      this.up = false;
      return o;
    }
    if (s.state === 'glide') { this.reset(); o.pump = true; return o; }
    if (s.covered || this.mode === 'barrel') {
      // Hold a line low on the face, stall to go deeper, drive to get out.
      const deep = s.X < -7.5 || s.barrelT > 3.2;
      o.steer = clamp((0.3 * PI - s.q) * 1.1 - 0.2, -0.5, 0.4);
      if (Math.abs(o.steer) < 0.06) o.steer = 0;
      o.stall = !deep && s.X > -5.5 && s.barrelT < 3;
      o.pump = deep;
      if (deep && s.barrelT > 3.2 && s.q > 0.2 * PI) o.pop = true;
      if (this.t > 9 || (this.t > 3 && s.X > 3 && !s.covered && s.barrelT === 0 && this.t > 7)) this.set('air');
      return o;
    }
    const top = this.mode === 'pump' ? 0.5 * PI : 0.68 * PI;
    if (this.up && s.q > top) {
      if (this.mode === 'air' && s.X > 0) { o.pop = true; o.steer = 1; this.big = s.vs > 5; this.spin = -this.spin; this.n++; }
      else if (this.mode === 'over') { o.pump = s.X > 0; o.pop = s.X > 0 && s.vs > 2; o.steer = 1; if (this.t > 8) this.set('carve'); return o; }
      else { this.up = false; this.n++; }
    } else if (!this.up && s.q < 0.16 * PI) this.up = true;
    if (!o.pop) o.steer = this.up ? 0.95 : -0.95;
    o.pump = this.mode !== 'air' || !o.pop;
    if (s.X < 1) o.steer *= 0.55;
    if (this.n >= 2) {
      this.n = 0;
      this.set({ pump: 'carve', carve: 'barrel', barrel: 'air', air: 'carve', over: 'carve' }[this.mode]);
    }
    return o;
  }
}
