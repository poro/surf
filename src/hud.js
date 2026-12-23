// DOM heads-up display. Writes only when a value changes.
const $ = (id) => document.getElementById(id);

export class Hud {
  constructor() {
    this.cache = {};
    this.visible = true;
  }
  set(id, text) {
    if (this.cache[id] === text) return;
    this.cache[id] = text;
    $(id).textContent = text;
  }
  toggle() {
    this.visible = !this.visible;
    document.body.classList.toggle('cinematic', !this.visible);
  }
  started() { document.body.classList.add('playing'); }
  muted(m) {
    $('mute').textContent = m ? 'Sound off' : 'Sound on';
    $('mute').setAttribute('aria-pressed', String(m));
  }

  update(s, score, wave) {
    this.set('speed', String(Math.round(s.speed * 3.6)));
    this.set('score', Math.round(score.total).toLocaleString('en-US'));
    this.set('combo', '×' + score.combo.toFixed(score.combo % 1 ? 2 : 0).replace(/0$/, ''));
    this.set('height', wave.shape(Math.max(s.X, 0)).H.toFixed(1));
    this.set('number', `Wave ${wave.number}`);
    this.set('best', 'Best ' + Math.max(score.best, Math.round(score.total)).toLocaleString('en-US'));
    const bar = (score.combo > 1 ? score.left : 0).toFixed(2);
    if (this.cache.bar !== bar) { this.cache.bar = bar; $('combobar').style.transform = `scaleX(${bar})`; }
  }

  /** Persistent line for ongoing states: barrel time, air height. */
  live(text) {
    if (this.cache.live === text) return;
    this.cache.live = text;
    $('live').textContent = text || '';
    $('live').classList.toggle('on', !!text);
  }

  callout(title, detail = '', tone = '') {
    const box = $('callouts'), el = document.createElement('div');
    el.className = 'callout ' + tone;
    const a = document.createElement('b'), b = document.createElement('span');
    a.textContent = title;
    b.textContent = detail;
    el.append(a, b);
    box.append(el);
    while (box.children.length > 3) box.firstChild.remove();
    setTimeout(() => el.remove(), tone === 'bad' ? 2600 : 1700);
  }
}
