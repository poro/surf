// Textures are computed on the GPU at start-up: nothing is ever downloaded.
import { HEAD } from './common.js';

const HASH = `
uvec3 pcg(uvec3 v){
  v = v*1664525u + 1013904223u;
  v.x += v.y*v.z; v.y += v.z*v.x; v.z += v.x*v.y;
  v ^= v>>16u;
  v.x += v.y*v.z; v.y += v.z*v.x; v.z += v.x*v.y;
  return v;
}
vec3 h3(ivec3 p){ return vec3(pcg(uvec3(p+ivec3(4096))))*(1./4294967295.); }
ivec3 md(ivec3 p, int n){ return ((p%n)+n)%n; }
// Tileable gradient noise and Worley noise with integer period n.
float grad3(vec3 x, int n){
  ivec3 i = ivec3(floor(x)); vec3 f = fract(x), u = f*f*f*(f*(f*6.-15.)+10.);
  float r = 0.;
  for(int k=0;k<8;k++){
    ivec3 c = ivec3(k&1,(k>>1)&1,(k>>2)&1);
    vec3 w = mix(1.-u, u, vec3(c));
    r += w.x*w.y*w.z*dot(h3(md(i+c,n))*2.-1., f-vec3(c));
  }
  return r;
}
vec2 worley(vec3 x, int n){
  ivec3 i = ivec3(floor(x)); vec3 f = fract(x);
  vec2 d = vec2(9.);
  for(int a=-1;a<=1;a++) for(int b=-1;b<=1;b++) for(int c=-1;c<=1;c++){
    ivec3 o = ivec3(a,b,c);
    vec3 r = vec3(o)+h3(md(i+o,n))-f;
    float e = dot(r,r);
    if(e<d.x) d = vec2(e,d.x); else if(e<d.y) d.y = e;
  }
  return sqrt(d);
}`;

/** 512^2 tile. r: fbm, g: foam lace (cell walls), b: bubbles, a: broad fbm. */
export const NOISE_FS = HEAD + HASH + `
in vec2 vUv; out vec4 o;
float fbm(vec2 p, int n, float z){
  float a=.5, s=0.;
  for(int i=0;i<6;i++){ s += a*grad3(vec3(p*float(n),z+.37), n); a*=.52; n*=2; }
  return s;
}
void main(){
  vec2 u = vUv;
  vec2 w = vec2(fbm(u,4,1.), fbm(u,4,5.))*.10;
  vec2 c1 = worley(vec3((u+w)*7., .5), 7);
  vec2 c2 = worley(vec3((u+w*.6)*17., .5), 17);
  vec2 c3 = worley(vec3(u*41., .5), 41);
  float lace = max(1.-smoothstep(0.,.30,c1.y-c1.x), .72*(1.-smoothstep(0.,.34,c2.y-c2.x)));
  lace *= .75+.6*fbm(u,8,9.);
  float bub = 1.-c3.x*.8;
  o = vec4(fbm(u,8,2.)*.9+.5, lace, bub*.6+.4*(1.-c2.x), fbm(u,3,7.)*.9+.5);
}`;

/** 512^2 tile of water-surface slopes. rg: ripple slopes, b: height, a: caustic web. */
export const NORMAL_FS = HEAD + HASH + `
in vec2 vUv; out vec4 o;
float h(vec2 p){
  float a=.5, s=0.; int n=5;
  for(int i=0;i<6;i++){
    float g = grad3(vec3(p*float(n), float(i)*3.7+.4), n);
    s += a*(i<3 ? (.5-sqrt(g*g+.004))*.9 : g);   // sharp crests, smooth troughs
    a *= .47; n *= 2;
  }
  return s;
}
void main(){
  float e = 1./512.;
  float c = h(vUv);
  vec2 g = vec2(h(vUv+vec2(e,0))-h(vUv-vec2(e,0)), h(vUv+vec2(0,e))-h(vUv-vec2(0,e)))/(2.*e);
  vec2 w = worley(vec3(vUv*9.+g*.06, .5), 9);
  o = vec4(clamp(g*.030+.5,0.,1.), clamp(c,0.,1.), 1.-smoothstep(0.,.5,w.y-w.x));
}`;

/** 64^3 cloud noise. r: Perlin-Worley shape, g: erosion detail. */
export const VOLUME_FS = HEAD + HASH + `
uniform float uSlice; in vec2 vUv; out vec4 o;
void main(){
  vec3 p = vec3(vUv, uSlice);
  float per = grad3(p*4.,4)*.6+grad3(p*8.,8)*.3+grad3(p*16.,16)*.15;
  float w1 = 1.-worley(p*4.,4).x, w2 = 1.-worley(p*8.,8).x, w3 = 1.-worley(p*16.,16).x;
  float wf = w1*.625+w2*.25+w3*.125;
  float shape = clamp((per*1.1+.5)*.45 + wf*.62, 0., 1.);
  float det = w2*.5+w3*.35+(1.-worley(p*24.,24).x)*.15;
  o = vec4(shape, det, 0., 1.);
}`;

/** Volumetric cumulus, ray-marched into a sky panorama a few columns per frame. */
export const CLOUD_FS = HEAD + `
uniform sampler3D uVol;
uniform sampler2D uNoise;
uniform float uCloudTime;
uniform vec3 uSunDir;
in vec2 vUv; out vec4 o;
const float B=850., T=2900.;
float density(vec3 p, bool fine){
  float h = (p.y-B)/(T-B);
  if(h<0.||h>1.) return 0.;
  p.xz += vec2(uCloudTime*9., -uCloudTime*4.);
  float cov = texture(uNoise, p.xz/21000.+.13).a;
  cov = smoothstep(.38,.66, cov + .10*(texture(uNoise,p.xz/6400.).r-.5));
  float top = mix(.22,1.,cov);
  float prof = smoothstep(0.,.07,h)*(1.-smoothstep(top*.45,top,h));
  float s = textureLod(uVol, p/vec3(3300.,2900.,3300.), 0.).r;
  float d = s*prof - (1.-cov*.62);
  d = d + .28*prof*cov;
  if(d<=0.) return 0.;
  if(fine){
    float e = textureLod(uVol, p/870., 0.).g;
    d -= (1.-e)*.20*(1.-smoothstep(0.,.5,d));
  }
  return max(d,0.)*3.4;
}
void main(){
  float az = (vUv.x-.5)*6.2831853, y = vUv.y*vUv.y;
  float c = sqrt(max(1.-y*y,0.));
  vec3 d = vec3(cos(az)*c, y, sin(az)*c);
  o = vec4(0.);
  if(y<.012) return;
  // Slightly curved layer: clouds sink toward the horizon instead of piling up.
  float t0 = B/(y+.02), t1 = min(T/(y+.02), t0+9000.);
  if(t0>42000.) return;
  const int N = 72;
  float dt = (t1-t0)/float(N);
  float j = fract(52.9829189*fract(dot(gl_FragCoord.xy, vec2(.06711056,.00583715))));
  float t = t0+dt*j, tr = 1.;
  float mu = dot(d,uSunDir);
  float ph = mix(.75, 1.9, pow(max(mu,0.),5.)) + 1.8*pow(max(mu,0.),40.);
  vec3 col = vec3(0.); float depth = 0., wsum = 0.;
  for(int i=0;i<N;i++){
    vec3 p = d*t; p.y += t*.02;
    float ds = density(p, true);
    if(ds>.002){
      float l = 0., st = 90.;
      for(int k=0;k<6;k++){ l += density(p+uSunDir*st, false)*st*.55; st *= 1.75; }
      l *= .010;
      float beer = max(exp(-l), .30*exp(-l*.22));
      float powder = 1.-.55*exp(-ds*7.);
      float h = clamp((p.y-B)/(T-B),0.,1.);
      vec3 amb = mix(vec3(.36,.50,.66), vec3(.62,.76,.92), h)*.92;
      vec3 li = vec3(1.0,.90,.76)*beer*powder*ph*1.15 + amb;
      float a = 1.-exp(-ds*dt*.011);
      col += tr*a*li; depth += tr*a*t; wsum += tr*a;
      tr *= 1.-a;
      if(tr<.01) break;
    }
    t += dt;
  }
  float al = 1.-tr;
  if(wsum>0.){
    float far = exp(-pow(depth/wsum/21000., 1.4));
    col = mix(vec3(.66,.84,.94)*al, col, far*.85+.15*far);
    al *= mix(.25,1.,far);
    col *= mix(.25,1.,far);
  }
  o = vec4(sqrt(clamp(col/2.2,0.,1.)), al);
}`;
