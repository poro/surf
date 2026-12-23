// Game loop: fixed-step physics, events to score/sound/spray, then render.
import { Wave } from './wave.js';
import { Surfer } from './surfer.js';
import { Autopilot } from './autopilot.js';
import { BodyMesh } from './body.js';
import { Spray, Wake } from './particles.js';
import { Camera } from './camera.js';
import { Renderer } from './renderer.js';
import { Input } from './input.js';
import { Audio } from './audio.js';
import { Score } from './score.js';
import { Hud } from './hud.js';
import { clamp, mul, add } from './math.js';

const STEP = 1 / 120;
const params = new URLSearchParams(location.search);
const mobile = matchMedia('(pointer: coarse)').matches;
const canvas = document.getElementById('view');

function boot() {
  const wave = new Wave(), hud = new Hud(), audio = new Audio(), score = new Score(), pilot = new Autopilot();
  const spray = new Spray(mobile ? 2600 : 6000), wake = new Wake(), body = new BodyMesh(), cam = new Camera();
  const quality = mobile ? 0.45 : 1;
  const surfer = new Surfer(wave, onEvent);
  body.update(surfer, 0);
  const renderer = new Renderer(canvas, body, spray, mobile);
  let demo = true, time = 0, wet = 0, paused = false, last = performance.now();
  const locked = params.has('demo');
  if (locked) { hud.started(); hud.toggle(); }
  cam.snap(surfer, wave);

  const worldVel = () => (surfer.state === 'air' ? surfer.vel : add(mul(surfer.f.e1, surfer.vx), mul(surfer.f.ts, surfer.vs)));

  function say(name, base, detail, tone) {
    if (demo) return;
    const pts = score.trick(name, base);
    hud.callout(name, `${detail ? detail + '  ' : ''}+${pts.toLocaleString('en-US')}`, tone);
    audio.chime(Math.round((score.combo - 1) * 1.5));
  }

  function onEvent(type, e) {
    const v = worldVel(), p = surfer.pos;
    switch (type) {
      case 'bottomTurn': say('Bottom turn', 80 + e.sweep * 40 + e.speed * 4); break;
      case 'topTurn':
        say(e.sweep > 2 ? 'Roundhouse carve' : 'Top-turn carve', 130 + e.sweep * 70 + e.speed * 8);
        audio.splash(0.5, 1900);
        break;
      case 'lip':
        spray.burst(p, [v[0] * 0.8, 5.5, -1], 170, 4.5, 0.055, 4);
        audio.splash(0.8, 1700);
        cam.shake = Math.max(cam.shake, 0.35);
        if (e.power > 5) say('Off the lip', 160 + e.power * 14);
        break;
      case 'boost':
        spray.burst(p, [v[0] * 0.4, 2, 1], 70, 3);
        audio.splash(0.35, 2400);
        break;
      case 'launch':
        spray.burst(p, [v[0] * 0.75, e.power * 0.75, 0.5], 230, 3.4, 0.05, 3);
        audio.splash(0.7, 2100);
        break;
      case 'next':
        // The origin has moved to the next wave; bring everything along.
        cam.shift(e.shift);
        spray.shift(e.shift);
        wake.shift(e.shift, wave);
        break;
      case 'catch':
        spray.burst(p, [v[0] * 0.7, 2, 1], 120, 3);
        audio.splash(0.6, 1500);
        say(`Wave ${e.number}`, e.paddled ? 260 : 150, e.paddled ? 'Paddled in' : 'Picked up', 'big');
        break;
      case 'land': {
        spray.burst(p, [v[0] * 0.7, 3, 2.5], 320, 5, 0.06, 4);
        audio.splash(1.2, 1100);
        cam.shake = Math.max(cam.shake, clamp(e.impact / 14, 0.25, 0.9));
        wet = Math.max(wet, 0.3);
        if (e.behind) {
          const spin = e.degrees ? `${e.degrees} over the top` : 'Over the top';
          say((e.grab > 0.2 ? 'Grab ' : '') + (e.grab > 0.2 ? spin.toLowerCase() : spin), 450 + e.height * 90 + e.degrees * 1.9 + e.grab * 320, `${e.height.toFixed(1)} m`, 'big');
          if (e.clean) say('Backside landing', 150, '', 'soft');
          break;
        }
        const air = 200 + e.height * 90 + e.time * 90, turns = e.degrees;
        const name = turns ? `${turns} air${turns % 360 ? ' reverse' : ''}` : e.height > 2.6 ? 'Huge air' : 'Air';
        say((e.grab > 0.2 ? 'Rail grab ' : '') + (e.grab > 0.2 ? name.toLowerCase() : name), air + turns * 1.9 + e.grab * 320, `${e.height.toFixed(1)} m`, 'big');
        if (e.clean) say('Clean landing', 120, '', 'soft');
        break;
      }
      case 'barrelIn':
        audio.splash(0.5, 600);
        if (!demo) hud.callout('Barrel', 'Hold the line', 'big');
        break;
      case 'barrelOut': {
        spray.spit(wave);
        audio.splash(1, 900);
        wet = Math.max(wet, 0.75);
        const pts = score.endBarrel();
        if (!demo && e.time > 0.6) {
          score.trick('Barrel', 100, 1 + e.time * 0.5);
          hud.callout(e.time > 4 ? 'Spat out!' : 'Barrel made', `${e.time.toFixed(1)} s  +${pts.toLocaleString('en-US')}`, 'big');
          audio.chime(6);
        }
        break;
      }
      case 'wipeout': {
        spray.burst(p, [v[0] * 0.5, 4, 2], 620, 7.5, 0.075, 6);
        audio.boom();
        cam.shake = 1.4;
        wet = 1;
        score.endBarrel();
        if (!demo) {
          const { score: total, record } = score.finish();
          const why = e.reason.charAt(0) + e.reason.slice(1).toLowerCase();
          hud.callout('Wipeout', why, 'bad');
          hud.callout(total.toLocaleString('en-US'), record && total ? 'New best wave' : 'Wave score', 'bad');
        }
      }
    }
  }

  function reset() {
    wave.reset(wave.targetH = 5.4);
    surfer.reset();
    wake.clear();
    score.reset();
    pilot.reset();
    hud.live('');
    cam.snap(surfer, wave);
  }

  function begin() {
    audio.start();
    if (!demo || locked) return false;
    demo = false;
    hud.started();
    reset();
    hud.callout('Paddle in', 'Drop, turn, climb', 'soft');
    return true;
  }

  const setMute = (m) => { audio.setMuted(m); hud.muted(m); };
  const input = new Input(canvas, {
    key(code) {
      if (code === 'KeyM') { audio.start(); setMute(!audio.muted); return; }
      if (code === 'KeyH') { hud.toggle(); return; }
      if (['Tab', 'Escape', 'F5', 'F11', 'F12'].includes(code)) return;
      if (begin()) { input.consumePop(); return; }
      if (code === 'KeyR' && !demo) reset();
    },
    press: begin,
  });
  document.getElementById('intro').addEventListener('click', begin);
  document.getElementById('mute').addEventListener('click', (e) => { audio.start(); setMute(!audio.muted); e.currentTarget.blur(); });
  document.getElementById('hide').addEventListener('click', (e) => { hud.toggle(); e.currentTarget.blur(); });
  document.addEventListener('visibilitychange', () => {
    paused = document.hidden;
    last = performance.now();
    if (audio.ctx) paused ? audio.ctx.suspend() : audio.ctx.resume();
  });
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); location.reload(); });

  function tick(dt) {
    const inp = demo ? pilot.control(surfer, dt) : input.read();
    const n = Math.max(1, Math.ceil(dt / STEP)), h = dt / n;
    for (let i = 0; i < n; i++) {
      const before = surfer.boostCd;
      wave.step(h, surfer.state === 'wipe' ? 4 : surfer.X);
      surfer.step(h, inp);
      if (inp.pop && (surfer.boostCd > before || surfer.state === 'air')) { inp.pop = false; input.consumePop(); }
    }
    surfer.animate(dt, inp);
    if (surfer.state === 'wipe' && surfer.stateT > 2.5) reset();

    if (surfer.covered) {
      const mult = score.inBarrel(dt, surfer.barrelT);
      if (!demo) hud.live(`Barrel ${surfer.barrelT.toFixed(1)} s  ×${mult.toFixed(1)}`);
    } else if (surfer.state === 'air' && !demo) {
      const deg = Math.abs(Math.round((surfer.spin * 180) / Math.PI / 10) * 10);
      hud.live(`Air ${Math.max(0, surfer.pos[1] - surfer.launchY).toFixed(1)} m${deg > 40 ? `  ${deg}°` : ''}`);
    } else if (surfer.state === 'glide' && !demo) hud.live(`Next wave ${Math.ceil(wave.near)} m`);
    else hud.live('');
    score.step(dt, surfer.state !== 'ride' || surfer.covered);
    // The set builds: a better ride meets a bigger wave.
    if (!demo) wave.targetH = 5.4 + 1.8 * clamp(score.total / 25000);

    wake.step(dt, surfer, wave);
    spray.ambient(dt, wave, quality);
    spray.carve(dt, surfer, wave, quality);
    spray.step(dt, wave);
    cam.step(dt, surfer, wave, demo && !locked, time);
    if (cam.inside > 0.4 && cam.inside < 0.7) wet = Math.max(wet, 0.3);
    wet *= Math.exp(-0.75 * dt);
    if (wet < 0.02) wet = 0;
  }

  function draw(dt) {
    wake.build(wave);
    body.update(surfer, time);
    renderer.render({ cam, wave, surfer, wake, time, wet }, dt);
  }

  function frame(now) {
    requestAnimationFrame(frame);
    if (paused) return;
    const ms = now - last;
    last = now;
    const dt = clamp(ms / 1000, 0.001, 0.05);
    time += dt;
    tick(dt);
    draw(dt);
    renderer.adapt(ms);
    audio.update(surfer, wave);
    if (!demo) hud.update(surfer, score, wave);
  }
  // Handy in the console, and used by automated checks.
  window.surf = {
    wave, surfer, cam, renderer, score, spray, wake, pilot,
    pause: (p) => { paused = p; last = performance.now(); },
    advance: (dt) => { time += dt; tick(dt); }, draw,
  };
  requestAnimationFrame((t) => { last = t; frame(t); });
}

try {
  boot();
} catch (err) {
  console.error(err);
  document.getElementById('lead').textContent = /WebGL2/.test(err.message)
    ? 'This game needs WebGL2. Try a current version of Chrome, Edge, Firefox or Safari.'
    : 'The graphics could not start on this device. Details are in the browser console.';
}
