// GLSL twin of ../wave.js plus the water vertex and fragment shaders.
import { HEAD, SKY } from './common.js';

export const WAVE = `
const float PI = 3.14159265;
uniform float uH0, uLP, uScroll, uTime, uLag, uTap, uBend, uSwellZ;
uniform vec2 uCalm;
uniform vec4 uSet[6];              // other waves: z, lag, shoulder height, size
float ss(float a, float b, float x){ x = clamp((x-a)/(b-a),0.,1.); return x*x*(3.-2.*x); }
float line(float tap, float X, float Xs){ return mix(tap,1.,ss(50.+28.*tap,8.,Xs))*(1.+.9*tap*ss(90.,260.,X)); }
float setLine(float X){ return 70.*ss(40.,290.,X); }
float crestLine(float X){ float x = max(X,0.)/22.; return mix(setLine(X), -6.*(sqrt(1.+x*x)-1.), uBend); }
struct Shape { float p,H,k,th,Hi,a,W,rT,D,R,bend; };
Shape shapeAt(float X){
  Shape s;
  float xw = X+uScroll, Xs = X+uLag;
  s.p = -Xs/uLP;
  float wob = 1.+.05*sin(xw*.045)+.025*sin(xw*.117+1.3);
  s.H = uH0*wob*line(uTap,X,Xs)*mix(1.,.42,ss(1.9,4.5,s.p));
  s.k = ss(26.,-6.,Xs);
  s.th = s.H*(.075*ss(0.,.8,s.p)+.5*ss(1.9,3.2,s.p));
  s.Hi = s.H-s.th;
  s.a = .42*s.Hi; s.W = 1.7*s.H;
  s.rT = clamp(s.p,0.,1.);
  s.D = .8*s.Hi+1.6*s.th;
  s.bend = crestLine(X);
  s.R = (1.-s.k)*s.W/PI+s.k*s.a;
  return s;
}
// Open-ocean swell, faded out near the breaking wave. y height, and its z-slope.
vec2 swell(float xw, float z){
  float zm = z + uSwellZ;
  vec3 ph = vec3(zm*.085+xw*.012, zm*.19-xw*.05+1.7, zm*.33+xw*.11+4.);
  vec3 a = vec3(.42,.17,.08);
  return vec2(dot(a,sin(ph)), dot(a*vec3(.085,.19,.33),cos(ph)));
}
// Another wave of the set, d metres shoreward of its crest: height, z-slope.
vec2 hump(float X, float d, vec4 w, out float H, out float p, out float k, out float toe){
  float Xs = X+w.y, xw = X+uScroll;
  p = -Xs/uLP; k = ss(26.,-6.,Xs);
  float wob = 1.+.05*sin(xw*.045)+.025*sin(xw*.117+1.3);
  H = uH0*w.w*wob*line(w.z,X,Xs)*mix(1.,.42,ss(1.9,4.5,p));
  toe = 1.7*H*(1.-.55*k)+.01;
  if(d<0.){
    float L = 2.*uH0, e = exp(max(d,-90.)/L), sech = 2.*e/(1.+e*e);
    return vec2(H*sech*sech, -2.*H/L*sech*sech*tanh(d/L));
  }
  if(d<toe) return .5*H*vec2(1.+cos(PI*d/toe), -PI/toe*sin(PI*d/toe));
  float u = (d-toe)*PI/toe, u2 = u*u, e = exp(-.15*u);
  return -.06*H*e*vec2(u2/(1.+u2), (2.*u/((1.+u2)*(1.+u2))-.15*u2/(1.+u2))*PI/toe);
}
// The rest of the ocean around the current wave: other waves plus chop.
vec2 sea(float X, float z){
  vec2 r = vec2(0.); float a,b,c,d, zs = z+crestLine(X)-setLine(X);
  for(int i=0;i<6;i++) if(uSet[i].w>0.) r += hump(X, zs-uSet[i].x, uSet[i], a,b,c,d);
  float m = z<0. ? ss(uCalm.x,uCalm.x+60.,-z) : ss(uCalm.y,uCalm.y+30.,z);
  return r + swell(X+uScroll,z)*m;
}
// seg 0 front water, 1 face, 2 lip underside, 3 lip top, 4 back of the wave.
// tn is the profile tangent (y,z), oriented along increasing material coordinate.
vec3 wavePoint(float X, float seg, float t, out vec2 tn, out Shape s, out float m){
  s = shapeAt(X);
  float Mf = .47*uH0, toe = (1.-s.k)*s.W;
  if(seg<.5){
    float u = t, u2 = u*u;
    float z = toe+u*s.R;
    vec2 sw = sea(X,z);
    float e = exp(-.15*u);
    tn = -vec2(-.06*s.H*e*(2.*u/((1.+u2)*(1.+u2))-.15*u2/(1.+u2))+sw.y*s.R, s.R);
    m = -u*s.R;
    return vec3(X, -.06*s.H*u2/(1.+u2)*e+sw.x, z+s.bend);
  }
  if(seg<1.5){
    tn = vec2(.5*s.Hi*sin(t), -toe/PI-s.k*s.a*cos(t));
    tn += vec2(0.,1e-3);
    m = t*Mf;
    return vec3(X, .5*s.Hi*(1.-cos(t)), toe*(1.-t/PI)-s.k*s.a*sin(t)+s.bend);
  }
  if(seg<3.5){
    float r = t*s.rT;                              // age of this water / fall time
    vec2 q = vec2(s.Hi*(1.-r*r), s.D*r+s.bend);           // ballistic sheet
    vec2 dq = vec2(-2.*s.Hi*r, s.D);
    if(seg<2.5){ tn = dq; m = PI*Mf+r*s.D*1.3; return vec3(X,q.x,q.y); }
    float off = s.th*(1.-t*t), doff = -2.*s.th*t/max(s.rT,.05);
    tn = -(dq+vec2(doff, .6*(off+doff*r)));
    m = PI*Mf-r*s.D*1.3;
    return vec3(X, q.x+off, q.y+.6*off*r);
  }
  float L = 2.*uH0, w = t, e = exp(-w/L), sech = 2.*e/(1.+e*e);
  vec2 sw = sea(X,-w);
  tn = vec2(-s.H*2./L*sech*sech*tanh(w/L)-sw.y, -1.);
  m = PI*Mf+w;
  return vec3(X, s.H*sech*sech+sw.x, -w+s.bend);
}
`;

export const WATER_VS = HEAD + WAVE + `
layout(location=0) in vec3 aV;   // X, seg, t
uniform mat4 uVP;
uniform float uTexX;               // scroll, wrapped: see renderer.js
uniform sampler2D uNoise;
out vec3 vPos, vN, vT;
out vec4 vA;   // m, height 0..1, thinness, foam
out vec4 vB;   // p, seg, t, tube
out vec4 vC;   // how much this is a face: detail, body light, thin glow, caustics
const vec4 TROUGH = vec4(.4,.5,.5,1.), FACE = vec4(1.);
vec4 backLight(float d){ return mix(vec4(.4, ss(3.5,0.,d)*.7+.12, .5, .3), TROUGH, ss(15.,30.,d)); }
void main(){
  Shape s, s1; vec2 tn, t1; float m, m1;
  float X = aV.x, h = .08+abs(X)*.002;
  vec3 P = wavePoint(X, aV.y, aV.z, tn, s, m);
  vec3 PX = wavePoint(X+h, aV.y, aV.z, t1, s1, m1) - P;
  vec3 T = normalize(vec3(0., tn)+vec3(0.,1e-5,0.));
  vec3 N = normalize(cross(PX, T));

  float p = s.p, seg = aV.y, t = aV.z, xw = X+uTexX, foam = 0., thin = 0.;
  float broken = ss(.8,1.35,p), hn = clamp(P.y/max(s.H,.1),0.,1.2);
  float gust = textureLod(uNoise, vec2(xw*.021,.3), 0.).r;
  if(seg<.5){
    float d = P.z-s.D;
    foam = broken*(ss(16.,-1.,d)*.95) + ss(.62,.98,p)*ss(2.6,.2,abs(d))*.9;
    foam = max(foam, .30*ss(2.6,.0,t)*ss(.0,.8,p));
  } else if(seg<1.5){
    float q = t/PI;
    thin = ss(.35,1.,q);
    foam = ss(.90,1.,q)*ss(.45,.8,s.k)*.75;
    foam = max(foam, .34*ss(-.1,.7,p)*ss(1.05,.1,q));
    foam = max(foam, ss(1.7,2.5,p));
  } else if(seg<3.5){
    thin = 1.;
    foam = ss(.62,1.,t)*ss(.02,.3,p)*(.55+gust*.6);
    if(seg>2.5) foam = max(foam, max(broken, ss(.0,.6,p)*.42));
    else foam = max(foam, ss(1.7,2.5,p));
  } else {
    thin = ss(3.5,0.,t);
    foam = max(ss(1.6,0.,t)*ss(.4,.8,s.k)*.8, broken*(.98*exp(-t/9.)+.40*exp(-t/45.)));
  }
  // Every wave of the set is lit and foams by the rules of the one being ridden.
  vec4 lit = seg<.5 ? TROUGH : seg<3.5 ? FACE : backLight(t);
  float white = 0.;
  if(seg<.5 || seg>3.5){
    float z = P.z-s.bend, zs = P.z-setLine(X);
    hn = clamp((seg>3.5 ? P.y-sea(X,z).x : 0.)/max(s.H,.1),0.,1.2);
    for(int i=0;i<6;i++){
      if(uSet[i].w<=0.) continue;
      float H,pj,kj,toe,d = zs-uSet[i].x;
      float y = hump(X,d,uSet[i],H,pj,kj,toe).x, br = ss(.8,1.35,pj), q = 1.-d/toe;
      hn = max(hn, y/max(H,.1));
      if(d<0.){
        lit += backLight(-d)-TROUGH;
        thin = max(thin, ss(3.5,0.,-d));
        foam = max(foam, max(ss(1.6,0.,-d)*ss(.4,.8,kj)*.8, br*(.98*exp(d/9.)+.40*exp(d/45.))));
      } else if(d<toe){
        lit = FACE;
        thin = max(thin, ss(.35,1.,q));
        foam = max(foam, max(ss(.90,1.,q)*ss(.45,.8,kj)*.75, max(.34*ss(-.1,.7,pj)*ss(1.05,.1,q), br)));
      } else foam = max(foam, br*ss(16.,-1.,d-toe)*.95);
      // Offshore wind feathers the crest before it breaks.
      foam = max(foam, ss(2.2,.1,abs(d))*ss(.40,.58,gust)*.85*uSet[i].w);
      white = max(white, br*exp(-abs(d)/6.));
    }
  }
  // The same feathering on the current wave, handing over to the lip foam.
  float crest = seg>3.5 ? t : seg>.5&&seg<1.5 ? (1.-t/PI)*1.7*s.H : 9.;
  foam = max(foam, ss(2.2,.1,crest)*ss(.40,.58,gust)*.85*(1.-ss(.25,.6,s.k)));
  // Whitewater boils: displace it with moving noise.
  float boil = broken*(seg>2.5 && seg<3.5 ? 1.-t*t*.6 : seg>3.5 ? exp(-t/6.) : seg<.5 ? .55*ss(9.,0.,P.z-s.D)*ss(-1.,.5,P.z-s.D) : 0.);
  boil = max(boil, white);
  if(boil>.01){
    vec2 q = vec2(xw*.075, m*.085);
    float b = textureLod(uNoise, q+vec2(uTime*.05,-uTime*.11), 1.).b + .8*textureLod(uNoise, q*2.4-vec2(uTime*.09,uTime*.06), 1.).r;
    P += N*(b-.75)*1.5*boil;
  }
  // The lip edge is ragged, throwing fingers of water.
  if(seg>1.5 && seg<3.5){
    float f = textureLod(uNoise, vec2(xw*.06, uTime*.04), 0.).r-.5 + .5*(textureLod(uNoise, vec2(xw*.23, uTime*.09), 0.).r-.5);
    P.yz += normalize(vec2(-2.*s.Hi*t*s.rT, s.D))*f*1.5*t*t*ss(.0,.35,p);
  }
  vPos = P; vN = N; vT = T;
  vA = vec4(m, hn, thin, clamp(foam,0.,1.));
  vC = clamp(lit,0.,1.);
  vB = vec4(p, seg, t, ss(.1,.8,p)*(seg>.5&&seg<2.5?1.:seg<.5?ss(s.D+.4,s.D-1.,P.z):0.));
  gl_Position = uVP*vec4(P,1.);
}`;

export const WATER_FS = HEAD + SKY + `
uniform vec3 uCam, uBoard;
uniform float uTexX, uTexFlow, uRipple, uTime, uBoardH, uShift;
uniform sampler2D uNoise, uNormal;
in vec3 vPos, vN, vT;
in vec4 vA, vB, vC;
out vec4 o;
float ss(float a, float b, float x){ x = clamp((x-a)/(b-a),0.,1.); return x*x*(3.-2.*x); }
void main(){
  vec3 toP = vPos-uCam; float dist = length(toP); vec3 V = -toP/dist;
  vec3 N = normalize(vN), T = normalize(vT);
  bool back = dot(N,V)<0.;
  if(back) N = -N;
  vec3 B = normalize(cross(T,N));
  B *= sign(B.x+1e-6);
  float p = vB.x, seg = vB.y, tube = clamp(vB.w,0.,1.), h = clamp(vA.y,0.,1.);
  float thin = vA.z, foamA = vA.w;

  // Material coordinates: glued to the water, which streams up the face.
  vec2 uv = vec2(vPos.x+uTexX, vA.x-uTexFlow);
  float face = ss(.03,.35,h)*(seg>2.5&&seg<3.5 ? .4 : vC.x);

  // --- Ripple normals: stretched along the flow on the face ---
  vec2 s1 = texture(uNormal, vec2(uv.x*.055, vA.x*mix(.055,.020,face)-uRipple)+uTime*vec2(.004,.006)).rg-.5;
  vec2 s2 = texture(uNormal, uv.yx*vec2(.13,.12)-uTime*vec2(.012,.007)).gr-.5;
  vec2 s3 = texture(uNormal, uv*vec2(.61,.47)+uTime*vec2(.03,-.02)).rg-.5;
  float nearD = exp(-dist/26.), farD = 1./(1.+dist*.004);
  vec2 sl = (s1*1.9*mix(1.,.75,face) + s2*1.05*mix(1.,.8,face) + s3*.8*nearD)*farD;
  sl *= mix(1.,.62,tube);
  vec3 Nd = normalize(N - B*sl.x - T*sl.y);

  float NV = clamp(dot(Nd,V),0.,1.);
  float fres = .02+.98*pow(1.-NV,5.);
  fres *= mix(1.,.80,face);

  // --- Reflection: sky and clouds, or the sea itself for downward rays ---
  vec3 R = reflect(-V,Nd);
  vec3 seaCol = vec3(.004,.105,.150);
  vec3 refl = mix(seaCol*1.6, skyFull(normalize(vec3(R.x,max(R.y,.02),R.z)), 3.), ss(-.12,.16,R.y));
  refl = mix(refl, vec3(.03,.42,.44), tube*.75);

  // --- Volume: absorption plus light scattered through the wave ---
  float toSun = max(dot(-V,SUN),0.);
  float reef = ss(-10.,60.,vPos.z-uShift);
  vec3 deep = mix(vec3(.002,.050,.105), vec3(.004,.175,.215), reef);
  float up = max(Nd.y,0.);
  vec3 col = deep*(.55+.65*up) + vec3(.0,.055,.06)*(.5+.5*dot(Nd,SUN));
  float lum = texture(uNoise, uv*vec2(.035,.012)).a;
  float glow = pow(h,2.1)*(.35+1.0*lum);
  vec3 teal = mix(vec3(.0,.24,.30), vec3(.03,.78,.62), clamp(glow*1.2,0.,1.));
  float trans = .30+.80*pow(toSun,4.)+.30*max(dot(N,-SUN)*.5+.5,0.);
  float bodyMask = vC.y;
  col += teal*glow*trans*bodyMask*1.05;
  col += vec3(.10,.90,.68)*thin*thin*(.05+.34*pow(toSun,5.))*vC.z;
  // Ripples focus sunlight inside the wall.
  float web = texture(uNormal, uv*vec2(.085,.030)+sl*.05).a*texture(uNormal, uv*vec2(.13,.052)+.4-sl*.04).a;
  col += vec3(.25,1.,.85)*web*(.05+.42*glow)*(seg>2.5&&seg<3.5 ? .3 : vC.w)*exp(-dist/90.)*bodyMask;
  // Inside the tube: a cathedral of teal, dimmer the deeper you are.
  float depthIn = ss(.9,2.6,p)*tube;
  col = mix(col, col*vec3(.50,.72,.78), tube*.35+depthIn*.5);
  col += vec3(.01,.15,.155)*tube*(1.-depthIn*.7)*(.5+.9*lum);

  col = mix(col, refl, fres);

  // --- Sun glints ---
  vec3 Hv = normalize(V+SUN);
  float nh = max(dot(Nd,Hv),0.);
  float sharp = mix(420.,90.,ss(20.,400.,dist));
  float spec = pow(nh,sharp)*mix(9.,2.6,ss(20.,400.,dist)) + pow(nh,60.)*.22;
  vec2 gl = texture(uNormal, uv*1.9+uTime*vec2(.11,.07)).rg-.5;
  float spark = pow(max(dot(normalize(Nd-B*gl.x*1.5-T*gl.y*1.5),Hv),0.),700.)*14.*exp(-dist/45.);
  col += SUNCOL*(spec+spark)*(1.-tube*.85);

  // --- Foam: lace that thickens into solid whitewater ---
  float lace = texture(uNoise, uv*vec2(.11,.075)).g*.62 + texture(uNoise, uv*vec2(.31,.23)+.37).g*.38;
  float bub = texture(uNoise, uv*vec2(.42,.36)+vec2(0.,uTime*.02)).b;
  float brk = texture(uNoise, uv*vec2(.027,.019)+.21).r;
  // Thin residual streaks everywhere on the face keep the flow readable.
  float amt = max(foamA, .24*ss(.45,.75,brk)*exp(-dist/70.));
  float pat = lace*.75+bub*.30+(brk-.5)*.5;
  float f = ss(1.02-amt*1.12, 1.30-amt*1.05, pat+.13);
  f = max(f, ss(.72,1.,amt)*(.72+.28*bub));
  f = mix(f, amt*.55, ss(60.,400.,dist)*.8);
  vec2 fs = texture(uNoise, uv*.12+.01).br-texture(uNoise, uv*.12-.01).br;
  vec3 Nf = normalize(N - B*fs.x*2.4 - T*fs.y*2.4 + vec3(0.,.25,0.));
  float wrap = clamp(dot(Nf,SUN)*.6+.48,0.,1.);
  vec3 foamCol = mix(vec3(.30,.56,.66), vec3(1.16,1.08,.96), wrap)*(.66+.40*bub);
  foamCol += vec3(.9,.75,.5)*pow(toSun,6.)*.35*thin;
  foamCol = mix(foamCol, vec3(.16,.58,.58)*(.6+bub*.6), tube*(.72+.2*depthIn));
  col = mix(col, foamCol, clamp(f,0.,1.)*.96);

  // Soft contact shadow under the board.
  vec3 bd = vPos-uBoard;
  col *= 1.-.55*exp(-dot(bd,bd)*1.6)*uBoardH;

  col = haze(col, -V, dist, 1500.);
  o = vec4(col,1.);
}`;

/** Foam ribbon torn open by the board; it rides on the same moving water. */
export const WAKE_VS = HEAD + `
layout(location=0) in vec3 aP;
layout(location=1) in vec4 aW;  // across -1..1, along metres, strength, age
uniform mat4 uVP; out vec4 vW; out vec3 vPos;
void main(){ vW=aW; vPos=aP; gl_Position=uVP*vec4(aP,1.); gl_Position.z-=.0006*gl_Position.w; }`;
export const WAKE_FS = HEAD + `
uniform sampler2D uNoise; uniform float uShade; in vec4 vW; in vec3 vPos; out vec4 o;
void main(){
  float a = abs(vW.x), age = vW.w;
  vec2 uv = vec2(vW.y*.16, vW.x*.09*(1.+age*.5));
  float n = texture(uNoise,uv).g*.7+texture(uNoise,uv*2.7+.3).b*.45;
  float edge = exp(-pow((a-.72)*4.5,2.))*.9;
  float core = (1.-smoothstep(.35,1.,a))*exp(-age*1.1);
  float k = (edge+core*1.1)*vW.z*exp(-age*.55);
  float f = smoothstep(.62-k*.62, .95-k*.42, n)*smoothstep(1.,.86,a)*smoothstep(0.,.25,k)*smoothstep(.05,.17,age);
  vec3 c = mix(vec3(.93,1.02,1.02), vec3(.34,.78,.76), uShade);
  o = vec4(c*f,f)*.92;
}`;
