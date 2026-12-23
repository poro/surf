// WebGL2 renderer: HDR MSAA scene, sliced volumetric cloud panorama, bloom, post.
import { program, use, mesh, upload, texture, target, gridIndex } from './gl.js';
import { FULL_VS, SKY_FS, SUN } from './shaders/common.js';
import { NOISE_FS, NORMAL_FS, VOLUME_FS, CLOUD_FS } from './shaders/noise.js';
import { WATER_VS, WATER_FS, WAKE_VS, WAKE_FS } from './shaders/wave.js';
import * as S from './shaders/scene.js';
import { WAKE_SIZE } from './particles.js';
import { buildCoast } from './coast.js';
import { perspective, viewMatrix, mulMat, dot, clamp } from './math.js';

const SLICES = 96;

export class Renderer {
  constructor(canvas, body, spray, mobile) {
    const gl = (this.gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' }));
    if (!gl) throw new Error('WebGL2 is not available in this browser.');
    this.canvas = canvas;
    this.mobile = mobile;
    this.scale = 1;
    this.hdr = !!gl.getExtension('EXT_color_buffer_float') || !!gl.getExtension('EXT_color_buffer_half_float');
    this.maxPt = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1];
    this.empty = gl.createVertexArray();

    this.prog = {
      sky: program(gl, FULL_VS, SKY_FS), cloud: program(gl, FULL_VS, CLOUD_FS),
      water: program(gl, WATER_VS, WATER_FS), wake: program(gl, WAKE_VS, WAKE_FS),
      body: program(gl, S.BODY_VS, S.BODY_FS), coast: program(gl, S.COAST_VS, S.COAST_FS),
      spray: program(gl, S.SPRAY_VS, S.SPRAY_FS), bright: program(gl, FULL_VS, S.BRIGHT_FS),
      down: program(gl, FULL_VS, S.DOWN_FS), up: program(gl, FULL_VS, S.UP_FS), post: program(gl, FULL_VS, S.POST_FS),
    };
    this.others = new Float32Array(24);
    this.bakeNoise();
    this.initPanorama();
    this.water = this.waterMesh();
    const coast = buildCoast();
    this.coast = mesh(gl, coast.attrs, coast.index);
    this.bodyData = body;
    this.body = mesh(gl, [[3, body.pos], [3, body.nor], [4, body.col]], body.idx, true);
    this.sprayData = spray;
    this.spray = mesh(gl, [[3, spray.pos], [4, spray.sty]], null, true);
    const { TRAIL, ACROSS } = WAKE_SIZE;
    this.wake = mesh(gl, [[3, new Float32Array(TRAIL * ACROSS * 3)], [4, new Float32Array(TRAIL * ACROSS * 4)]], gridIndex(TRAIL, ACROSS), true);
    this.resize();
  }

  full(fbo, w, h) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(0, 0, w, h);
    gl.bindVertexArray(this.empty);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  bakeNoise() {
    const gl = this.gl, N = 512;
    const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
    const bake = (fs) => {
      const tex = texture(gl, N, N, { wrap: gl.REPEAT, mips: true }), p = program(gl, FULL_VS, fs);
      use(gl, p);
      this.full(target(gl, tex, N, N).fbo, N, N);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.generateMipmap(gl.TEXTURE_2D);
      if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, this.mobile ? 4 : 8);
      return tex;
    };
    this.noise = bake(NOISE_FS);
    this.normal = bake(NORMAL_FS);
    const V = 64, vol = (this.volume = gl.createTexture()), p = program(gl, FULL_VS, VOLUME_FS), fbo = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_3D, vol);
    gl.texStorage3D(gl.TEXTURE_3D, 1, gl.RGBA8, V, V, V);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    for (let z = 0; z < V; z++) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, vol, 0, z);
      use(gl, p, { uSlice: (z + 0.5) / V });
      this.full(fbo, V, V);
    }
  }

  // Volumetric clouds are too costly per pixel per frame, so they are marched
  // into a panorama a few columns at a time and cross-faded between updates.
  initPanorama() {
    const gl = this.gl, W = this.mobile ? 2048 : 4096, H = W / 4;
    this.pano = [0, 1, 2].map(() => {
      const t = target(gl, texture(gl, W, H, { wrap: gl.REPEAT, wrapT: gl.CLAMP_TO_EDGE, mips: true }), W, H);
      gl.viewport(0, 0, W, H);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.bindTexture(gl.TEXTURE_2D, t.tex);
      gl.generateMipmap(gl.TEXTURE_2D);
      return t;
    });
    this.slice = 0;
    this.passes = 0;
    this.cloudTime = 300;
  }

  updateClouds(dt) {
    const gl = this.gl, dst = this.pano[2];
    if (this.slice === 0) this.cloudT0 = this.cloudTime;
    this.cloudTime += dt;
    use(gl, this.prog.cloud, { uVol: this.volume, uNoise: this.noise, uCloudTime: this.cloudT0, uSunDir: SUN });
    gl.enable(gl.SCISSOR_TEST);
    const n = this.passes < 1 ? 6 : 1, w = dst.w / SLICES;
    gl.scissor(Math.floor(this.slice * w), 0, Math.ceil(w * n) + 1, dst.h);
    this.full(dst.fbo, dst.w, dst.h);
    gl.disable(gl.SCISSOR_TEST);
    this.slice += n;
    if (this.slice >= SLICES) {
      gl.bindTexture(gl.TEXTURE_2D, dst.tex);
      gl.generateMipmap(gl.TEXTURE_2D);
      this.pano = [this.pano[1], this.pano[2], this.pano[0]];
      this.slice = 0;
      this.passes++;
    }
  }

  waterMesh() {
    const q = this.mobile ? 0.62 : 1, xs = [], rows = [];
    // Columns: 25 cm near the action, growing geometrically toward the horizon.
    let step = 0.26 / q, x = 22;
    for (let a = -30; a < 22; a += step) xs.push(a);
    for (let s = step; x < 9000; s *= 1.075) { xs.push(x); x += s; }
    x = -30;
    for (let s = step; x > -900; s *= 1.11) { x -= s; xs.unshift(x); }
    const run = (seg, n, f) => { n = Math.round(n * q); for (let i = 0; i <= n; i++) rows.push([seg, f(i / n)]); };
    // Rows: fine enough across the whole set for the crests to stay smooth.
    const spread = (seg, step) => {
      const t = [0];
      while (t.at(-1) < (seg ? 6000 : 1800)) t.push(t.at(-1) + step(t.at(-1)) / q);
      if (!seg) t.reverse();
      for (const v of t) rows.push([seg, v]);
    };
    spread(0, (u) => (u < 48 ? Math.min(0.05 + u * 0.09, 0.62) : (u - 48) * 0.13 + 0.62));
    run(1, 60, (u) => u * Math.PI);
    run(2, 26, (u) => u);
    run(3, 26, (u) => 1 - u);
    spread(4, (w) => (w < 100 ? Math.min(0.12 + w * 0.09, 1) : w < 290 ? 1.9 : (w - 290) * 0.13 + 1.9));
    const v = new Float32Array(rows.length * xs.length * 3);
    let k = 0;
    for (const [seg, t] of rows) for (const X of xs) { v[k++] = X; v[k++] = seg; v[k++] = t; }
    return mesh(this.gl, [[3, v]], gridIndex(rows.length, xs.length));
  }

  resize() {
    const gl = this.gl, c = this.canvas, dpr = Math.min(window.devicePixelRatio || 1, this.mobile ? 1.6 : 1.75) * this.scale;
    const w = Math.max(2, Math.round(c.clientWidth * dpr)), h = Math.max(2, Math.round(c.clientHeight * dpr));
    if (this.w === w && this.h === h) return;
    c.width = this.w = w;
    c.height = this.h = h;
    if (this.msaa) {
      gl.deleteFramebuffer(this.msaa);
      this.rbs.forEach((r) => gl.deleteRenderbuffer(r));
      [this.scene, ...this.bloom].forEach((t) => { gl.deleteFramebuffer(t.fbo); gl.deleteTexture(t.tex); });
    }
    const format = this.hdr ? gl.RGBA16F : gl.RGBA8;
    const max = gl.getInternalformatParameter(gl.RENDERBUFFER, format, gl.SAMPLES);
    const samples = Math.min(4, (max && max[0]) || 0);
    this.msaa = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.msaa);
    this.rbs = [[format, gl.COLOR_ATTACHMENT0], [gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]].map(([f, a]) => {
      const r = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, r);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, f, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, a, gl.RENDERBUFFER, r);
      return r;
    });
    this.scene = target(gl, texture(gl, w, h, { format }), w, h);
    this.bloom = [];
    for (let i = 1; i <= 6; i++) {
      const bw = Math.max(1, w >> i), bh = Math.max(1, h >> i);
      this.bloom.push(target(gl, texture(gl, bw, bh, { format }), bw, bh));
    }
  }

  /** Drop or raise the internal resolution to hold a smooth frame rate. */
  adapt(ms) {
    this.avg = (this.avg || 14) * 0.97 + Math.min(ms, 80) * 0.03;
    this.cool = (this.cool || 0) - 1;
    if (this.cool > 0 || this.passes < 1) return;
    if (this.avg > 21 && this.scale > 0.5) { this.scale = Math.max(0.5, this.scale * 0.85); this.cool = 90; }
    else if (this.avg < 10 && this.scale < 1) { this.scale = Math.min(1, this.scale * 1.1); this.cool = 240; }
  }

  render(view, dt) {
    const { gl, prog } = this, { cam, wave, surfer, wake, time, wet } = view;
    this.resize();
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    this.updateClouds(dt);

    const b = cam.basis(time), aspect = this.w / this.h;
    // Portrait phones get a taller field of view so the wave still fits.
    const fov = cam.fov * (aspect < 1 ? 1.28 : 1), tan = Math.tan(fov / 2);
    const P = perspective(fov, aspect, 0.12, 14000), VP = mulMat(P, viewMatrix(b.eye, b.right, b.up, b.fwd));
    this.others.fill(0);
    wave.others.slice(0, 6).forEach((w, i) => this.others.set([w.z, w.lag, w.tap, w.amp], i * 4));
    const common = {
      uVP: VP, uCam: b.eye, uTime: time, uNoise: this.noise, uNormal: this.normal,
      uH0: wave.H0, uLP: wave.LP, uScroll: wave.scroll,
      uLag: wave.lag, uTap: wave.tap, uBend: wave.bend, uSet: this.others, uCalm: wave.calm, uSwellZ: wave.swellZ, uShift: wave.shift,
      // Texture frequencies are whole multiples of 1/1000 m, so material
      // coordinates can wrap every kilometre and never lose float precision.
      uTexX: wave.scroll % 1000, uTexFlow: ((wave.flowM % 1000) + 1000) % 1000, uRipple: wave.ripple,
      uPanoA: this.pano[0].tex, uPanoB: this.pano[1].tex, uPanoMix: this.passes < 2 ? 1 : this.slice / SLICES,
      uShade: surfer.shade, uBoard: surfer.pos, uBoardH: surfer.state === 'wipe' ? 0 : 1,
    };

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.msaa);
    gl.viewport(0, 0, this.w, this.h);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);

    const bd = this.bodyData;
    const nv = bd.n;
    upload(gl, this.body.buffers[0], bd.pos, nv * 3);
    upload(gl, this.body.buffers[1], bd.nor, nv * 3);
    upload(gl, this.body.buffers[2], bd.col, nv * 4);
    use(gl, prog.body, common);
    gl.bindVertexArray(this.body.vao);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.bodyIdx || (this.bodyIdx = gl.getParameter(gl.ELEMENT_ARRAY_BUFFER_BINDING)));
    gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, bd.idx, 0, bd.k);
    gl.drawElements(gl.TRIANGLES, bd.k, gl.UNSIGNED_INT, 0);

    use(gl, prog.water, common);
    gl.bindVertexArray(this.water.vao);
    gl.drawElements(gl.TRIANGLES, this.water.count, gl.UNSIGNED_INT, 0);

    use(gl, prog.coast, common, { uCoast: 260 * Math.sin(wave.scroll * 0.0006) });
    gl.bindVertexArray(this.coast.vao);
    gl.drawElements(gl.TRIANGLES, this.coast.count, gl.UNSIGNED_INT, 0);

    use(gl, prog.sky, common, { uRight: b.right, uUp: b.up, uFwd: b.fwd, uTan: [tan * aspect, tan] });
    this.full(this.msaa, this.w, this.h);

    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (wake.count > 1) {
      upload(gl, this.wake.buffers[0], wake.pos);
      upload(gl, this.wake.buffers[1], wake.att);
      use(gl, prog.wake, common);
      gl.bindVertexArray(this.wake.vao);
      gl.drawElements(gl.TRIANGLES, (wake.count - 1) * (WAKE_SIZE.ACROSS - 1) * 6, gl.UNSIGNED_INT, 0);
    }
    const sp = this.sprayData;
    if (sp.n) {
      upload(gl, this.spray.buffers[0], sp.pos, sp.n * 3);
      upload(gl, this.spray.buffers[1], sp.sty, sp.n * 4);
      use(gl, prog.spray, common, { uPx: this.h / tan, uMaxPt: Math.min(this.maxPt, this.h * 0.5) });
      gl.bindVertexArray(this.spray.vao);
      gl.drawArrays(gl.POINTS, 0, sp.n);
    }
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(true);

    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.msaa);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.scene.fbo);
    gl.blitFramebuffer(0, 0, this.w, this.h, 0, 0, this.w, this.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);

    // Bloom pyramid.
    let src = this.scene;
    this.bloom.forEach((t, i) => {
      use(gl, i ? prog.down : prog.bright, { uTex: src.tex, uTexel: [1 / src.w, 1 / src.h] });
      this.full(t.fbo, t.w, t.h);
      src = t;
    });
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = this.bloom.length - 1; i > 0; i--) {
      const a = this.bloom[i], t = this.bloom[i - 1];
      use(gl, prog.up, { uTex: a.tex, uTexel: [0.5 / a.w, 0.5 / a.h] });
      this.full(t.fbo, t.w, t.h);
    }
    gl.disable(gl.BLEND);

    const sf = dot(SUN, b.fwd), sx = dot(SUN, b.right) / (sf * tan * aspect), sy = dot(SUN, b.up) / (sf * tan);
    use(gl, prog.post, common, {
      uTex: this.scene.tex, uBloom: this.bloom[0].tex, uWet: wet, uAspect: aspect, uSpeed: clamp((surfer.speed - 10) / 7),
      uSunUv: [sx * 0.5 + 0.5, sy * 0.5 + 0.5],
      uSunVis: sf > 0 ? clamp(1.7 - Math.max(Math.abs(sx), Math.abs(sy))) : 0,
    });
    this.full(null, this.w, this.h);
  }
}
