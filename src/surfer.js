// Surfer dynamics. On the water the state is a point (X, q) on the wave surface
// plus a tangent velocity; in the air it is a plain ballistic body. Jumping over
// the wave ends in a glide across the trough until the next wave picks him up.
import { G, FLOW } from './wave.js';
import { clamp, mix, ss, ease, wrapPi, norm, mad, mul, add, dot, cross, rotate, lerp3, rand, TAU } from './math.js';

const PI = Math.PI;
const DRAG = 0.0105; // quadratic planing drag, 1/m
const GRIP = 13; // how fast fins align velocity with the board, 1/s
const TURN = 3.3; // max turn rate, rad/s

export class Surfer {
  constructor(wave, emit) {
    this.wave = wave;
    this.emit = emit;
    this.reset();
  }

  reset() {
    Object.assign(this, {
      state: 'ride', X: 11, q: 0.42 * PI, vx: 11.5, vs: 0, psi: -0.2, dpsi: 0,
      bank: 0, crouch: 0.35, grab: 0, reach: 0, shade: 0, stateT: 0, safe: 1.6,
      covered: false, barrelT: 0, sweep: 0, sweepDir: 0, sweepQ: 0, highT: 0, boostCd: 0,
      spin: 0, dspin: 0, airT: 0, vel: [0, 0, 0], peakY: 0, launchY: 0, grabT: 0, switchYaw: 0,
      over: false, pumped: false, held: 0, pitch: 0, driftA: 0, spray: 0, slip: 0, tumble: null, reason: '',
    });
    this.wave.off = false;
    this.f = this.wave.frame(this.X, this.q);
    this.pos = this.f.pos;
    this.F = [1, 0, 0];
    this.U = [0, 1, 0];
    this.bodyUp = [0, 1, 0];
    this.updatePose(1);
  }

  get speed() {
    return this.state === 'ride' ? Math.hypot(this.vx, this.vs) : this.state === 'glide' ? this.v : Math.hypot(this.vel[0], this.vel[1]);
  }

  step(dt, inp) {
    this.stateT += dt;
    this.safe -= dt;
    this.boostCd -= dt;
    if (this.state === 'ride') this.ride(dt, inp);
    else if (this.state === 'air') this.air(dt, inp);
    else if (this.state === 'glide') this.glide(dt, inp);
    else this.wiped(dt);
    this.updatePose(dt);
  }

  ride(dt, inp) {
    const f = (this.f = this.wave.frame(this.X, this.q)), sh = f.sh;
    const steep = Math.max(f.ts[1], 0);

    // Gravity, projected on the surface: this is what drives a surfboard.
    this.vx -= G * f.e1[1] * dt;
    this.vs -= G * f.ts[1] * dt;

    // Everything hydrodynamic acts on velocity relative to the moving water.
    let rx = this.vx, rs = this.vs - FLOW;
    let v = Math.hypot(rx, rs), ang = Math.atan2(rs, rx);

    // Steering. Hands off, the board trims onto a line across the lower face.
    let want;
    if (Math.abs(inp.steer) > 0.05) {
      want = inp.steer > 0 ? inp.steer * 1.3 : inp.steer * 1.15;
    } else {
      want = -Math.asin(clamp(FLOW / Math.max(v, 4))) + 0.06 + clamp((0.33 * PI - this.q) * 0.35, -0.35, 0.35);
    }
    const bite = ss(1.5, 8, v);
    const rate = clamp((want - this.psi) * 5.5, -TURN, TURN) * bite * (inp.stall ? 0.8 : 1);
    this.dpsi += (rate - this.dpsi) * ease(11, dt);
    this.psi += this.dpsi * dt;

    // Fins and rail rotate momentum toward the nose; slipping scrubs speed.
    const slip = wrapPi(this.psi - ang);
    this.slip = slip;
    ang += slip * ease(GRIP, dt);
    v *= Math.exp(-0.55 * slip * slip * dt);

    // Drag, stall, and the work done by the legs when pumping through turns.
    v -= (DRAG * v * v + (inp.stall ? 3.4 : 0) + (this.q < -0.4 ? 0.8 : 0)) * dt;
    const pump = Math.abs(this.dpsi) * (0.35 + 0.75 * steep) * (inp.pump ? 1.5 : 1) + (inp.pump ? 0.5 + steep : 0);
    v += pump * ss(19, 9, v) * dt;
    v = Math.max(v, 0.5);

    this.vx = Math.cos(ang) * v;
    this.vs = Math.sin(ang) * v + FLOW;

    // Tangent velocity to surface coordinates.
    const dX = this.vx / f.lx;
    this.X += (dX - this.wave.speed) * dt;
    this.q += ((this.vs - dX * f.skew) / f.lq) * dt;

    this.trackTurns(dt, v);
    this.spray = ss(1.0, 3.0, Math.abs(this.dpsi)) * ss(5, 13, v);

    // --- The pocket, the barrel and everything that can go wrong in them ---
    const p = sh.p, z = f.pos[2], lipZ = sh.D * sh.rT;
    const covered = p > 0.32 && z < lipZ - 0.2 && this.q > -1.5;
    if (covered) {
      this.barrelT += dt;
      if (this.barrelT > 0.25 && !this.covered) { this.covered = true; this.emit('barrelIn'); }
    } else if (p < 0.24 || !this.covered) {
      if (this.covered) this.emit('barrelOut', { time: this.barrelT });
      this.covered = false;
      this.barrelT = 0;
    }
    if (this.safe < 0) {
      if (p > 0.78 && p < 1.15 && z > lipZ - 0.45 && z < lipZ + 1) return this.wipe('LIP TO THE HEAD');
      if (p > 1.0 && z >= lipZ - 0.45) return this.wipe('CAUGHT BY WHITEWATER');
      if (sh.p > 1.2 && sh.Hi < (inp.stall ? 2.3 : 3)) return this.wipe('BARREL COLLAPSED');
      if (p > 2.5) return this.wipe('CAUGHT BY WHITEWATER');
      if (v < 2.2) return this.wipe('BOGGED A RAIL');
    } else if (p > 0.8) this.X = -0.8 * this.wave.LP;

    if (this.boostCd < 0 && inp.pop) {
      this.boostCd = 0.9;
      if (this.q > 0.4 * PI && p < 0.2) return this.launch(true, inp);
      this.vx += 2.6 * Math.cos(this.psi);
      this.vs += 2.6 * Math.sin(this.psi);
      this.emit('boost');
    }

    // Top of the wave: fly, smack the lip, or go over the falls.
    if (p > 0.12) {
      if (this.q > 0.56 * PI) {
        this.q = 0.56 * PI;
        this.vs = Math.min(this.vs, 0);
        this.highT += dt;
        if (this.highT > 0.55 && inp.steer > 0.3 && this.safe < 0) return this.wipe('OVER THE FALLS');
      } else this.highT = Math.max(0, this.highT - dt * 2);
    } else {
      this.highT = 0;
      if (this.q > 0.8 * PI) {
        if (this.vs > (inp.pump ? 4 : 6.2) && inp.steer > 0.3) return this.launch(false, inp);
        this.q = 0.8 * PI;
        if (this.vs > 2.5) this.emit('lip', { power: this.vs });
        this.vs = Math.min(this.vs, -0.5);
        this.psi = Math.min(this.psi, -0.15);
        this.dpsi = Math.min(this.dpsi, -2.2);
      }
    }
    this.q = Math.max(this.q, -7);
    this.pos = this.f.pos;
  }

  /** Integrate heading change to recognise bottom turns and top-turn carves. */
  trackTurns(dt, v) {
    const dir = Math.abs(this.dpsi) > 0.6 ? Math.sign(this.dpsi) : 0;
    if (dir !== this.sweepDir) {
      if (this.sweep > 1.15 && v > 6.5) {
        const top = this.sweepDir < 0;
        if (top ? this.sweepQ > 0.42 * PI : this.sweepQ < 0.42 * PI)
          this.emit(top ? 'topTurn' : 'bottomTurn', { sweep: this.sweep, speed: v });
      }
      this.sweepDir = dir;
      this.sweep = 0;
      this.sweepQ = this.q;
    }
    this.sweep += Math.abs(this.dpsi) * dt;
  }

  launch(popped, inp) {
    const f = this.f, w = this.wave;
    const vUp = clamp(Math.max(this.vs, 0) * 0.62 + (popped ? 3.4 : 1.2), 3.6, 10.5);
    const y0 = f.pos[1] + 0.15;
    // The pitching lip carries the board shoreward at just the rate needed to
    // come back down on the open face.
    const land = f.sh.H * 0.42;
    const t = (vUp + Math.sqrt(vUp * vUp + 2 * G * Math.max(y0 - land, 0))) / G;
    const sh = f.sh, zLand = Math.max(0.55 * (1 - sh.k) * sh.W, 0.4);
    this.vel = [Math.max(this.vx, 9.5), vUp, (zLand + 0.6 + sh.bend - f.pos[2]) / t];
    this.pos = add(f.pos, [0, 0.15, 0]);
    Object.assign(this, {
      state: 'air', stateT: 0, spin: 0, dspin: 0, airT: 0, grabT: 0, spray: 0, sweep: 0,
      launchY: y0, peakY: y0, over: false, pitch: 0, driftA: 0, covered: false, barrelT: 0, F0: this.F, U0: this.U,
    });
    w.lastLaunch = w.time;
    // Pumping into the lip carries the board up and over the back instead.
    if (inp.pump && this.q > 0.5 * PI) this.goOver(inp);
    this.emit('launch', { power: this.vel[1], over: this.over });
  }

  /**
   * Aim the flight across the crest and down the back. The legs supply enough
   * lift to clear it; the wave rolling on underneath does the rest, so in its
   * frame the board drifts seaward: out past the lip first, then back over it.
   */
  goOver(inp) {
    const sh = this.wave.shape(this.pos[0]), y = this.pos[1], z = this.pos[2] - sh.bend;
    const clear = sh.H + 0.5, up = Math.max(this.vel[1], Math.sqrt(2 * G * Math.max(clear + 0.7 - y, 0.5)));
    this.vel[1] = Math.min(up, 11.5);
    const tc = (this.vel[1] - Math.sqrt(Math.max(this.vel[1] ** 2 - 2 * G * Math.max(clear - y, 0), 0))) / G;
    const down = this.wave.top(this.pos[0], sh.bend - 7.5), T = (this.vel[1] + Math.sqrt(this.vel[1] ** 2 + 2 * G * Math.max(y - down, 0))) / G;
    // Quadratic drift through: here now, at the lip at tc, 7.5 m behind it at T.
    const a = Math.max(tc, 0.12), za = (0.5 - z) / a, zb = (-7.5 - z) / T;
    this.driftA = (2 * (zb - za)) / Math.max(T - a, 0.2);
    this.vel[2] = za - (this.driftA * a) / 2;
    this.over = true;
    this.pumped = true;
    this.held = Math.sign(inp.steer); // the climbing turn is not a spin
  }

  air(dt, inp) {
    this.airT += dt;
    if (!this.over && inp.pump && this.airT < 0.3 && this.vel[1] > 2.5 && this.wave.shape(this.pos[0]).p < 0.2) this.goOver(inp);
    this.vel[1] -= G * dt;
    if (this.over) this.vel[2] += this.driftA * dt;
    this.pos = [
      this.pos[0] + (this.vel[0] - this.wave.speed) * dt,
      this.pos[1] + this.vel[1] * dt,
      this.pos[2] + this.vel[2] * dt,
    ];
    this.X = this.pos[0];
    this.peakY = Math.max(this.peakY, this.pos[1]);
    if (inp.stall) this.grabT += dt;

    // Rotation: throw it with the steer input, let go to spot the landing.
    if (this.held && Math.sign(inp.steer) !== this.held) this.held = 0;
    const steer = this.held ? 0 : inp.steer;
    if (Math.abs(steer) > 0.15) this.dspin += (steer * 7.4 - this.dspin) * ease(7, dt);
    else {
      const err = wrapPi(this.spin);
      this.dspin += ((Math.abs(err) < 1.25 ? -err * 6 : this.dspin * 0.9) - this.dspin) * ease(6, dt);
    }
    this.spin += this.dspin * dt;

    if (this.over) {
      // Weight forward tips the nose down, crouching back lifts it. Still pumping
      // from the take-off is only untidy; throwing the weight forward again dives.
      if (!inp.pump) this.pumped = false;
      if (this.vel[1] < 0) this.pitch = clamp(this.pitch + ((inp.pump ? (this.pumped ? 0.6 : 1.8) : 0) - (inp.stall ? 0.9 : 0) - this.pitch * 0.8) * dt, -0.35, 1.2);
      const z = this.pos[2] - this.wave.shape(this.pos[0]).bend;
      if (z < -1 && this.vel[1] < 0 && this.pos[1] < this.wave.top(this.pos[0], this.pos[2]) + 0.06) this.landBehind();
      else if (this.airT > 4) this.wipe('MISSED THE WAVE');
      return;
    }
    if (this.airT < 0.25) return;
    const hit = this.wave.project(this.pos);
    if (hit.dist < 0.06 && this.vel[1] < 1) this.land(hit);
    else if (this.pos[1] < -1) this.wipe('MISSED THE WAVE');
  }

  land({ q, f }) {
    const turns = this.spin / TAU, err = Math.abs(wrapPi(this.spin)), half = Math.abs(PI - err);
    const impact = -dot(this.vel, f.n);
    const info = {
      degrees: Math.round(Math.abs(turns) * 2) * 180, height: this.peakY - this.launchY,
      time: this.airT, grab: this.grabT, impact, clean: err < 0.45,
    };
    this.pos = f.pos;
    this.f = f;
    if (f.sh.p > 0.75) return this.wipe('LANDED IN THE LIP');
    if (err > 0.95 && half > 0.55) return this.wipe('LANDED SIDEWAYS');
    if (q < -0.9 && impact > 6.5) return this.wipe('LANDED FLAT');
    this.q = Math.min(q, 0.75 * PI);
    this.vx = Math.max(dot(this.vel, f.e1), 8);
    this.vs = clamp(dot(this.vel, f.ts), -7, 1);
    if (!info.clean) this.vx *= 0.82;
    this.psi = clamp(Math.atan2(this.vs - FLOW, this.vx), -0.9, 0);
    this.dpsi = 0;
    this.switchYaw = wrapPi(this.spin);
    Object.assign(this, { state: 'ride', stateT: 0, safe: 0.35, sweep: 0, sweepDir: 0 });
    this.emit('land', info);
  }

  landBehind() {
    const w = this.wave, X = this.pos[0], err = Math.abs(wrapPi(this.spin)), half = Math.abs(PI - err);
    this.X = X;
    this.q = w.param(X, this.pos[2] - w.shape(X).bend);
    const f = (this.f = w.frame(X, this.q));
    const info = {
      degrees: Math.round(Math.abs(this.spin / TAU) * 2) * 180, height: this.peakY - this.launchY,
      time: this.airT, grab: this.grabT, impact: -dot(this.vel, f.n), clean: err < 0.45 && this.pitch < 0.45, behind: true,
    };
    const nose = this.pitch;
    this.pos = f.pos;
    if (err > 0.95 && half > 0.55) return this.wipe('LANDED SIDEWAYS');
    if (nose > 0.72) return this.wipe('NOSE DIVE');
    this.v = clamp(this.vel[0], 8, 13) * (info.clean ? 1 : 0.8);
    this.psi = 0;
    this.dpsi = 0;
    this.switchYaw = wrapPi(this.spin);
    Object.assign(this, { state: 'glide', stateT: 0, sweep: 0, sweepDir: 0, over: false, pitch: 0, vs: w.flow, vx: this.v });
    w.off = true;
    w.near = 60;
    this.emit('land', info);
  }

  /** Between waves: planing over flat water while the next one rolls in. */
  glide(dt, inp) {
    const w = this.wave, f = (this.f = w.frame(this.X, this.q));
    // Speed bleeds off to a paddle; W works for more, S sits down and waits.
    const cruise = inp.pump ? 9.5 : inp.stall ? 3.5 : 6;
    this.v += (cruise - this.v) * ease(inp.pump && this.v < cruise ? 0.9 : 0.45, dt);
    if (this.boostCd < 0 && inp.pop) {
      this.boostCd = 0.9;
      this.v = Math.min(this.v + 2.2, 13);
      this.emit('boost');
    }
    const want = Math.abs(inp.steer) > 0.05 ? inp.steer * 0.85 : 0.04;
    const rate = clamp((want - this.psi) * 4.5, -TURN * 0.75, TURN * 0.75);
    this.dpsi += (rate - this.dpsi) * ease(9, dt);
    this.psi += this.dpsi * dt;
    this.spray = 0.7 * ss(0.8, 2.4, Math.abs(this.dpsi)) * ss(4, 10, this.v);

    // The wave leaves at its own speed; the board adds a little to that.
    this.vx = this.v * Math.cos(this.psi);
    this.vs = Math.max(w.flow + 0.45 * this.v * Math.sin(this.psi) + (inp.pump ? 2.5 : 0), 3);
    w.follow = this.vx + (this.X - 10) * 0.6;
    const dX = this.vx / f.lx;
    this.X += (dX - w.speed) * dt;
    this.q += ((this.vs - dX * f.skew) / f.lq) * dt;

    if (this.q > PI) {
      const back = (this.q - PI) * w.Mf, gap = -w.set[0].z - back; // metres to the next crest
      w.near = gap - 1.7 * w.H0 * 0.85;
      if (gap < 27) this.next(-back);
    } else {
      w.near = Math.max(-this.q, 0) * f.sh.R;
      if (this.q > 0.2 * PI) return this.caught();
    }
    this.pos = this.f.pos;
  }

  /** Hand over to the wave in front of us; see Wave.promote. */
  next(z) {
    const S = this.wave.promote(this.X);
    this.q = this.wave.param(this.X, z + S);
    this.f = this.wave.frame(this.X, this.q);
    this.emit('next', { shift: S });
  }

  /** The face has lifted the board: from here on it is an ordinary ride. */
  caught() {
    const paddled = this.v > 7.5;
    this.wave.off = false;
    this.vx = Math.max(this.v + 1.5, 10.5);
    this.vs = Math.min(this.vs, 3.5);
    this.psi = clamp(this.psi, -0.3, 0.3);
    Object.assign(this, { state: 'ride', stateT: 0, safe: 1.6, sweep: 0, sweepDir: 0, sweepQ: this.q });
    this.pos = this.f.pos;
    this.emit('catch', { paddled, number: this.wave.number });
  }

  wipe(reason) {
    if (this.state === 'wipe') return;
    const v = this.state === 'air' ? this.vel : add(mul(this.f.e1, this.vx), mul(this.f.ts, this.vs));
    this.reason = reason;
    this.tumble = {
      vel: [v[0] * 0.55, rand(2.5, 4.5), v[2] * 0.4 + 2.2],
      axis: norm([rand(-1, 1), rand(-0.3, 0.3), rand(0.4, 1)]),
      boardPos: this.pos.slice(), boardVel: [v[0] * 0.6 + 1, rand(5, 7.5), rand(1, 3)], boardAng: 0,
    };
    Object.assign(this, { state: 'wipe', stateT: 0, spray: 0, covered: false, barrelT: 0 });
    this.emit('wipeout', { reason });
  }

  wiped(dt) {
    const t = this.tumble;
    const move = (p, v, drag) => {
      const z = p[2] - this.wave.shape(p[0]).bend, under = p[1] < (z < 0 ? this.wave.top(p[0], p[2]) : 0) + 0.2;
      v[1] -= (under ? -3 : G) * dt;
      const d = Math.exp(-(under ? 2.8 : drag) * dt);
      v[0] *= d; v[1] *= d; v[2] *= d;
      return [p[0] + (v[0] - this.wave.speed * (under ? 0.35 : 0.7)) * dt, p[1] + v[1] * dt, p[2] + v[2] * dt];
    };
    this.pos = move(this.pos, t.vel, 0.2);
    t.boardPos = move(t.boardPos, t.boardVel, 0.1);
    t.boardAng += 7 * Math.exp(-this.stateT) * dt;
    if (this.wave.off) this.wave.follow = 4;
    this.X = this.pos[0];
  }

  /** Derive the board frame (F, U) and the body's own up vector. */
  updatePose(dt) {
    const Y = [0, 1, 0];
    this.switchYaw *= Math.exp(-6 * dt);
    if (this.state === 'ride' || this.state === 'glide') {
      const f = this.f, c = Math.cos(this.psi), s = Math.sin(this.psi);
      const F = norm(add(mul(f.e1, c), mul(f.ts, s)));
      const left = norm(add(mul(f.e1, -s), mul(f.ts, c)));
      this.bank += (clamp(this.dpsi * 0.27, -0.85, 0.85) - this.bank) * ease(12, dt);
      const lift = lerp3(f.n, Y, 0.3 * Math.max(f.n[1], 0) + 0.12);
      this.U = norm(add(lift, mul(left, this.bank * 0.75)));
      this.bodyUp = norm(add(lerp3(f.n, Y, 0.52), mul(left, this.bank * 1.05)));
      this.F = this.switchYaw ? rotate(F, this.U, this.switchYaw) : F;
    } else if (this.state === 'air') {
      const t = ss(0, 0.45, this.airT), v = this.vel;
      const F = norm(lerp3(this.F0, norm([v[0], v[1] * (this.over ? 0.4 : 0.55) - this.pitch * v[0], 0.1 * v[2]]), t));
      let U = lerp3(this.U0, [0.05, 1, 0.35], t);
      U = norm(mad(U, F, -dot(U, F)));
      this.F = rotate(F, U, this.spin);
      this.U = norm(add(U, mul(cross(U, this.F), clamp(this.dspin * 0.06, -0.4, 0.4))));
      this.bodyUp = this.U;
      this.bank *= Math.exp(-5 * dt);
    } else if (this.tumble) {
      const w = 6 * Math.exp(-0.8 * this.stateT) * dt;
      this.bodyUp = rotate(this.bodyUp, this.tumble.axis, w);
      this.F = rotate(this.F, this.tumble.axis, w);
      this.U = this.bodyUp;
    }
    this.F = norm(mad(this.F, this.U, -dot(this.F, this.U)));
  }

  /** Smooth the animation-only channels (crouch, grab, hand in the wall). */
  animate(dt, inp) {
    const riding = this.state === 'ride' || this.state === 'glide';
    let c = 0.34 + 0.22 * Math.min(Math.abs(this.dpsi) / TURN, 1) + (inp.stall ? 0.42 : 0) - (inp.pump ? 0.14 : 0);
    if (this.covered) c = Math.max(c, 0.78);
    if (this.state === 'air') c = inp.stall ? 1 : mix(0.75, 0.45, ss(0, 0.8, this.airT));
    if (riding && this.stateT < 0.35 && this.wave.time > 1) c = Math.max(c, 0.95);
    this.crouch += (clamp(c) - this.crouch) * ease(9, dt);
    this.grab += ((this.state === 'air' && inp.stall ? 1 : 0) - this.grab) * ease(10, dt);
    this.reach += ((this.covered ? 1 : 0) - this.reach) * ease(5, dt);
    this.shade += ((this.covered ? 1 : 0) - this.shade) * ease(4, dt);
  }
}
