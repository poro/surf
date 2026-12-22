// Keyboard, mouse and touch, reduced to one small record the physics reads.
import { clamp } from './math.js';

const KEYS = {
  ArrowLeft: 'up', KeyA: 'up', ArrowRight: 'down', KeyD: 'down',
  ArrowUp: 'pump', KeyW: 'pump', ArrowDown: 'stall', KeyS: 'stall', ShiftLeft: 'stall', ShiftRight: 'stall',
};

export class Input {
  constructor(el, on) {
    this.held = new Set();
    this.popAt = -1;
    this.drag = null;
    addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (KEYS[e.code] || e.code === 'Space') e.preventDefault();
      if (e.repeat) return;
      if (KEYS[e.code]) this.held.add(e.code);
      if (e.code === 'Space') this.pop();
      on.key(e.code);
    });
    addEventListener('keyup', (e) => this.held.delete(e.code));
    addEventListener('blur', () => { this.held.clear(); this.drag = null; });

    el.addEventListener('pointerdown', (e) => {
      if (e.button > 0) return;
      const started = on.press();
      if (this.drag && this.drag.id !== e.pointerId) { this.pop(); return; } // second finger
      el.setPointerCapture?.(e.pointerId);
      this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, dy: 0, t: performance.now(), far: started ? 99 : 0 };
    });
    el.addEventListener('pointermove', (e) => {
      const d = this.drag;
      if (!d || d.id !== e.pointerId) return;
      const r = clamp(Math.min(innerWidth, innerHeight) * 0.16, 50, 120);
      d.dx = (e.clientX - d.x) / r;
      d.dy = (e.clientY - d.y) / r;
      d.far = Math.max(d.far, Math.hypot(d.dx, d.dy));
      // The anchor trails the finger, so reversing direction responds at once.
      if (Math.abs(d.dx) > 1.15) { d.x = e.clientX - Math.sign(d.dx) * r * 1.15; d.dx = Math.sign(d.dx) * 1.15; }
      if (Math.abs(d.dy) > 1.3) { d.y = e.clientY - Math.sign(d.dy) * r * 1.3; d.dy = Math.sign(d.dy) * 1.3; }
    });
    const end = (e) => {
      const d = this.drag;
      if (!d || d.id !== e.pointerId) return;
      if (e.type === 'pointerup' && performance.now() - d.t < 260 && d.far < 0.25) this.pop();
      this.drag = null;
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  pop() { this.popAt = performance.now(); }

  read() {
    const has = (a) => [...this.held].some((k) => KEYS[k] === a);
    let steer = (has('up') ? 1 : 0) - (has('down') ? 1 : 0), pump = has('pump'), stall = has('stall');
    const d = this.drag;
    if (d) {
      if (Math.abs(d.dx) > 0.12) steer = clamp(steer - d.dx, -1, 1);
      pump ||= d.dy < -0.55;
      stall ||= d.dy > 0.55;
    }
    return { steer, pump, stall, pop: performance.now() - this.popAt < 160 };
  }
  consumePop() { this.popAt = -1; }
}
