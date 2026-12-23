// Surfer/board, coastline, particles and post-processing shaders.
import { HEAD, SKY } from './common.js';

export const BODY_VS = HEAD + `
layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; layout(location=2) in vec4 aC;
uniform mat4 uVP; out vec3 vPos,vN; out vec4 vC;
void main(){ vPos=aP; vN=aN; vC=aC; gl_Position=uVP*vec4(aP,1.); }`;
export const BODY_FS = HEAD + SKY + `
uniform vec3 uCam; uniform float uShade; in vec3 vPos,vN; in vec4 vC; out vec4 o;
void main(){
  vec3 V = normalize(uCam-vPos), N = normalize(vN);
  if(dot(N,V)<0.) N=-N;
  float gloss = vC.a;
  float d = max(dot(N,SUN)*.8+.2,0.);
  vec3 amb = mix(vec3(.05,.36,.38), vec3(.42,.62,.85), N.y*.5+.5)*.72;
  amb += vec3(.0,.30,.28)*max(-N.z,0.)*.6;                       // teal bounce off the wall
  vec3 c = vC.rgb*(SUNCOL*d*1.9*(1.-uShade*.75) + amb*(1.-uShade*.35));
  float rim = pow(1.-max(dot(N,V),0.),3.);
  c += SUNCOL*rim*pow(max(dot(-V,SUN),0.),1.5)*.6*(1.-uShade*.5);
  c += rim*vec3(.20,.42,.50)*.16;
  vec3 H = normalize(V+SUN);
  c += SUNCOL*(pow(max(dot(N,H),0.),mix(18.,160.,gloss))*mix(.05,1.5,gloss))*(1.-uShade*.7);
  vec3 R = reflect(-V,N);
  c = mix(c, skyGrad(vec3(R.x,abs(R.y),R.z)), gloss*(.03+.40*rim)*(1.-uShade*.6));
  o = vec4(c,1.);
}`;

export const COAST_VS = HEAD + `
layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; layout(location=2) in vec4 aC;
uniform mat4 uVP; uniform float uCoast, uShift; out vec3 vPos,vN; out vec4 vC;
void main(){ vPos=aP-vec3(uCoast,0.,-uShift); vN=aN; vC=aC; gl_Position=uVP*vec4(vPos,1.); }`;
export const COAST_FS = HEAD + SKY + `
uniform vec3 uCam; uniform sampler2D uNoise; in vec3 vPos,vN; in vec4 vC; out vec4 o;
void main(){
  vec3 d = vPos-uCam; float dist = length(d); d/=dist;
  vec3 N = normalize(vN);
  vec2 q = vec2(vC.x, vPos.y);
  float n = texture(uNoise,q*vec2(.0042,.0021)).r, n2 = texture(uNoise,q*vec2(.016,.0065)).r;
  N = normalize(N+vec3(n2-.5,0.,n-.5)*.7);
  float steep = 1.-clamp(N.y,0.,1.);
  vec3 green = mix(vec3(.035,.115,.030), vec3(.13,.24,.050), n2);
  vec3 rock = mix(vec3(.16,.075,.045), vec3(.27,.15,.095), n);
  rock *= .75+.5*smoothstep(.4,.6,texture(uNoise,vec2(vC.x*.0008,vPos.y*.011)).r);  // lava strata
  float veg = smoothstep(.93,.62,steep+(n-.5)*.55)*smoothstep(4.,45.,vPos.y);
  vec3 c = mix(rock,green,veg);
  float sun = max(dot(N,SUN),0.);
  c *= SUNCOL*(sun*2.3+pow(max(dot(d,SUN),0.),3.)*.18) + vec3(.26,.38,.52)*(.45+.55*N.y)*mix(.45,1.,vC.y);
  // Waterfalls thread down the deepest flutes.
  float wf = vC.z*smoothstep(.45,.6,texture(uNoise,vec2(vC.x*.02,vPos.y*.012+vC.w)).r+.12);
  c = mix(c, vec3(.75,.85,.9), wf*.8);
  // Surf and sea mist at the foot of the cliffs.
  c = mix(c, vec3(.9,.96,1.), smoothstep(9.,0.,vPos.y)*.75);
  vec3 hz = skyGrad(normalize(vec3(d.x,.06,d.z)));
  float f = 1.-exp(-dist/7800.-smoothstep(160.,0.,vPos.y)*dist/9000.);
  o = vec4(mix(c,hz*vec3(.80,.90,1.0),f),1.);
}`;

export const SPRAY_VS = HEAD + `
layout(location=0) in vec3 aP; layout(location=1) in vec4 aS; // size, alpha, kind, seed
uniform mat4 uVP; uniform float uPx, uMaxPt; uniform vec3 uCam;
out vec4 vS; out vec3 vPos;
void main(){
  vS=aS; vPos=aP; gl_Position=uVP*vec4(aP,1.);
  float px = .5*uPx*aS.x/max(gl_Position.w,.1);
  vS.y *= smoothstep(.5, aS.z>.5 ? 7.5 : 1.8, gl_Position.w);
  if(px<1.6){ vS.y*=px/1.6; px=1.6; }
  gl_PointSize=min(px,uMaxPt);
}`;
export const SPRAY_FS = HEAD + SKY + `
uniform sampler2D uNoise; uniform vec3 uCam; uniform float uShade; in vec4 vS; in vec3 vPos; out vec4 o;
void main(){
  vec2 q = gl_PointCoord*2.-1.; float r = dot(q,q); if(r>1.) discard;
  vec3 V = normalize(vPos-uCam); float s = max(dot(V,SUN),0.);
  float a; vec3 c;
  if(vS.z>.5){                                   // mist: noisy, soft puff
    float n = texture(uNoise, q*.11+vec2(vS.w,vS.w*7.3)).b*.7+texture(uNoise,q*.3+vS.w*3.1).r*.6;
    a = pow(1.-r,1.6)*smoothstep(.55,1.15,n+(1.-r)*.45);
    c = mix(vec3(.74,.90,.96), vec3(1.05,1.02,.95), clamp(.55-q.y*.45,0.,1.)) + SUNCOL*pow(s,5.)*.35;
  } else {                                       // droplet: tiny lens with a hot spot
    a = smoothstep(1.,.35,r);
    c = vec3(.82,.97,1.)*(.75+.35*(1.-r)) + SUNCOL*(pow(s,4.)*.8+smoothstep(.35,0.,length(q-vec2(-.3,-.35)))*.7);
  }
  c = mix(c, c*vec3(.35,.80,.78), uShade*.7);
  a *= vS.y;
  o = vec4(c*a,a);
}`;

export const BRIGHT_FS = HEAD + `
uniform sampler2D uTex; uniform vec2 uTexel; in vec2 vUv; out vec4 o;
void main(){
  vec3 c = vec3(0.);
  for(int i=0;i<4;i++) c += min(texture(uTex,vUv+uTexel*vec2(float(i&1)*2.-1.,float(i>>1)*2.-1.)).rgb,vec3(12.));
  c*=.25; float l = max(c.r,max(c.g,c.b));
  o = vec4(c*smoothstep(.95,2.2,l),1.);
}`;
export const DOWN_FS = HEAD + `
uniform sampler2D uTex; uniform vec2 uTexel; in vec2 vUv; out vec4 o;
void main(){
  vec3 c = texture(uTex,vUv).rgb*4.;
  for(int i=0;i<4;i++) c += texture(uTex,vUv+uTexel*vec2(float(i&1)*2.-1.,float(i>>1)*2.-1.)).rgb;
  o = vec4(c/8.,1.);
}`;
export const UP_FS = HEAD + `
uniform sampler2D uTex; uniform vec2 uTexel; in vec2 vUv; out vec4 o;
void main(){
  vec3 c = vec3(0.);
  for(int i=0;i<4;i++){
    vec2 d = vec2(float(i&1)*2.-1.,float(i>>1)*2.-1.);
    c += texture(uTex,vUv+uTexel*d).rgb*2.;
    c += texture(uTex,vUv+uTexel*2.*(i<2?vec2(d.x,0.):vec2(0.,d.x))).rgb;
  }
  o = vec4(c/12.*.92,1.);
}`;
export const POST_FS = HEAD + `
uniform sampler2D uTex, uBloom, uNoise; uniform vec2 uSunUv; uniform float uSunVis, uWet, uTime, uAspect, uSpeed;
in vec2 vUv; out vec4 o;
vec3 aces(vec3 x){ return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.); }
float h1(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
void main(){
  vec2 uv = vUv;
  // Water running down the lens after a barrel or a wipeout.
  if(uWet>.01){
    vec2 off = vec2(0.);
    for(int k=0;k<3;k++){
      float s = 5.+float(k)*5.;
      vec2 g = vec2(vUv.x*uAspect,vUv.y)*s; g.y += uTime*(.10+.05*float(k))*s*.4;
      vec2 id = floor(g), f = fract(g)-.5;
      float r = h1(id+float(k)*7.); f += (vec2(h1(id+3.),h1(id+9.))-.5)*.45;
      float rad = .30*r*step(1.-.55*uWet,h1(id+21.))*min(uWet*1.4,1.);
      float d = length(f*vec2(1.,.82));
      if(rad>.03) off += -f*smoothstep(rad,rad*.35,d)*.16;
    }
    vec2 sheet = texture(uNoise,vec2(vUv.x*.35*uAspect,vUv.y*.10+uTime*.10)).rb-.5;
    uv += off + sheet*uWet*uWet*.045;
  }
  vec2 c = uv-.5; float r2 = dot(c,c);
  float ab = .0016*r2*(1.+uSpeed*2.);
  vec3 col = vec3(texture(uTex,uv+c*ab*2.).r, texture(uTex,uv).g, texture(uTex,uv-c*ab*2.).b);
  col += texture(uBloom,uv).rgb*.105;
  // Light shafts through the spray.
  if(uSunVis>.01){
    vec3 g = vec3(0.); vec2 st = (uSunUv-uv)/18.; vec2 p = uv+st*h1(gl_FragCoord.xy+fract(uTime));
    float w = 1.;
    for(int i=0;i<16;i++){ g += texture(uBloom,p).rgb*w; w*=.92; p+=st; }
    col += min(g/16.,vec3(1.5))*.065*uSunVis*vec3(1.,.9,.72);
  }
  col *= 1.-r2*.62;
  col = aces(col*.92);
  float l = dot(col,vec3(.3,.59,.11));
  col = mix(vec3(l),col,1.13);
  col = pow(max(col,0.),vec3(1./2.2));
  col += (h1(gl_FragCoord.xy+fract(uTime)*61.)-.5)*.012;
  o = vec4(col,1.);
}`;
