// Shared GLSL: header, light, sky, cloud panorama lookup, haze.
import { norm } from '../math.js';

export const SUN = norm([0.8, 0.36, -0.36]);
const f = (x) => x.toFixed(5);

export const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler3D;
`;

export const SKY = `
const vec3 SUN = vec3(${SUN.map(f).join(',')});
const vec3 SUNCOL = vec3(1.0,.86,.66);
uniform sampler2D uPanoA, uPanoB;
uniform float uPanoMix;
vec3 skyGrad(vec3 d){
  float h = max(d.y, 0.);
  float s = max(dot(d, SUN), 0.);
  vec3 c = mix(vec3(.60,.84,.95), vec3(.13,.46,.86), smoothstep(0.,.30,h));
  c = mix(c, vec3(.035,.20,.60), smoothstep(.15,.95,h));
  c += vec3(1.,.72,.42) * (pow(s,6.)*.12 + pow(s,48.)*.26) * (1.-.4*h);
  return c;
}
vec3 sunDisk(vec3 d){
  float s = max(dot(d, SUN), 0.);
  return SUNCOL * (smoothstep(.99955,.99985,s)*16. + pow(s,900.)*1.6);
}
// The panorama stores premultiplied cloud light and opacity; v = sqrt(elevation).
vec4 cloudsAt(vec3 d, float lod){
  vec2 uv = vec2(atan(d.z,d.x)/6.2831853+.5, sqrt(clamp(d.y,0.,1.)));
  vec4 c = mix(textureLod(uPanoA,uv,lod), textureLod(uPanoB,uv,lod), uPanoMix);
  c.rgb *= c.rgb * 2.2;
  return c;
}
vec3 skyFull(vec3 d, float lod){
  vec4 c = cloudsAt(d, lod);
  return skyGrad(d)*(1.-c.a) + c.rgb;
}
vec3 haze(vec3 col, vec3 d, float dist, float scale){
  vec3 h = skyGrad(normalize(vec3(d.x, .015, d.z)));
  return mix(h, col, exp(-pow(dist/scale, 1.15)));
}
`;

export const FULL_VS = HEAD + `
out vec2 vUv;
void main(){
  vec2 p = vec2((gl_VertexID<<1)&2, gl_VertexID&2);
  vUv = p;
  gl_Position = vec4(p*2.-1., 1., 1.);
}`;

export const SKY_FS = HEAD + SKY + `
uniform vec3 uRight, uUp, uFwd;
uniform vec2 uTan;
in vec2 vUv;
out vec4 o;
void main(){
  vec2 q = (vUv*2.-1.)*uTan;
  vec3 d = normalize(uFwd + uRight*q.x + uUp*q.y);
  vec4 c = cloudsAt(d, 0.);
  o = vec4((skyGrad(d)+sunDisk(d))*(1.-c.a) + c.rgb, 1.);
}`;
