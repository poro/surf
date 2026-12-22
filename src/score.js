// Scoring: trick values, repetition decay, combo chain and barrel multiplier.
import { clamp } from './math.js';

const HOLD = 5; // seconds a combo survives without a new trick

export class Score {
  constructor() {
    this.best = 0;
    try { this.best = +localStorage.getItem('surf.best') || 0; } catch { /* storage blocked */ }
    this.reset();
  }
  reset() {
    Object.assign(this, { total: 0, combo: 1, timer: 0, barrel: 0, last: '', repeats: 0, tricks: 0 });
  }
  get left() { return clamp(this.timer / HOLD); }

  /** Bank a trick; repeating the same move is worth less each time. */
  trick(name, base, chain = 1) {
    this.repeats = name === this.last ? this.repeats + 1 : 0;
    this.last = name;
    const pts = Math.round((base * this.combo * Math.max(0.35, 1 - 0.2 * this.repeats)) / 10) * 10;
    this.total += pts;
    this.combo = Math.min(this.combo + chain * (this.repeats ? 0.25 : 0.5), 12);
    this.timer = HOLD;
    this.tricks++;
    return pts;
  }

  /** Points per second in the tube grow with every second you stay in it. */
  inBarrel(dt, t) {
    const mult = 1 + t * 0.8, pts = 130 * mult * this.combo * dt;
    this.barrel += pts;
    this.total += pts;
    this.timer = HOLD;
    return mult;
  }
  endBarrel() {
    const b = this.barrel;
    this.barrel = 0;
    return Math.round(b);
  }

  step(dt, frozen) {
    if (frozen || this.combo <= 1) return;
    this.timer -= dt;
    if (this.timer <= 0) this.combo = 1;
  }

  finish() {
    const score = Math.round(this.total), record = score > this.best;
    if (record) {
      this.best = score;
      try { localStorage.setItem('surf.best', score); } catch { /* storage blocked */ }
    }
    return { score, record };
  }
}
