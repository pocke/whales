// 空のテクスチャを焼くシェーダー。焼き先を読まないように COMMON は使わない
import { STYLES, type StyleId } from './style';

const DIRECTION = /* glsl */ `
in vec2 vUv;
out vec4 outColor;
vec3 direction() {
  float v = vUv.y * 2. - 1.;
  float elevation = v * abs(v) * ${Math.PI / 2};
  float azimuth = (vUv.x - .5) * ${2 * Math.PI};
  return vec3(cos(elevation) * cos(azimuth), sin(elevation), cos(elevation) * sin(azimuth));
}`;

const UNIFORMS = /* glsl */ `
uniform vec3 trueSun, moonDir;
uniform float dusk, night, morning, overcast;

vec3 cloudOver(vec3 color) {
  float luma = dot(color, vec3(.3, .6, .1));
  return mix(color, vec3(.8, .89, 1.) * luma * .52, overcast * .92);
}`;

const PAINTED = /* glsl */ `
${UNIFORMS}
${DIRECTION}

vec3 lin(vec3 c) { return pow(c, vec3(2.2)); }

#if STYLE == 2
float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float noise(vec3 x) {
  vec3 i = floor(x), f = x - i;
  f = f * f * (3. - 2. * f);
  return mix(
    mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
#endif

void main() {
  vec3 d = direction();
  float k = pow(clamp(d.y, 0., 1.), .55);
  float side = dot(normalize(d.xz + 1e-5), normalize(trueSun.xz + 1e-5)) * .5 + .5;
  side *= side;

#if STYLE == 0
  vec3 horizon = vec3(.99, .93, .81), middle = vec3(.54, .80, .90), zenith = vec3(.22, .52, .82);
  vec3 nightHorizon = vec3(.36, .45, .68), nightMiddle = vec3(.18, .26, .53), nightZenith = vec3(.09, .12, .36);
#elif STYLE == 1
  vec3 horizon = vec3(.78, .96, .88), middle = vec3(.26, .78, .88), zenith = vec3(.06, .36, .80);
  vec3 nightHorizon = vec3(.12, .42, .58), nightMiddle = vec3(.10, .12, .44), nightZenith = vec3(.05, .03, .22);
#else
  vec3 horizon = vec3(.99, .92, .78), middle = vec3(.56, .79, .92), zenith = vec3(.22, .42, .76);
  vec3 nightHorizon = vec3(.30, .36, .62), nightMiddle = vec3(.11, .17, .45), nightZenith = vec3(.05, .07, .27);
#endif

#if STYLE == 2
  vec3 duskHorizon = mix(mix(vec3(.80, .58, .76), vec3(1., .70, .32), side), mix(vec3(.80, .80, .94), vec3(1., .86, .56), side), morning);
  vec3 duskMiddle = mix(mix(vec3(.62, .46, .76), vec3(.97, .46, .45), side), mix(vec3(.62, .72, .94), vec3(.98, .68, .66), side), morning);
  vec3 duskZenith = mix(vec3(.28, .30, .68), vec3(.30, .52, .82), morning);
#else
  vec3 duskHorizon = mix(mix(vec3(.93, .62, .68), vec3(1., .66, .36), side),
                         mix(vec3(.80, .78, .90), vec3(1., .84, .66), side), morning);
  vec3 duskMiddle = mix(mix(vec3(.60, .50, .74), vec3(.96, .55, .52), side),
                        mix(vec3(.66, .74, .92), vec3(.96, .72, .72), side), morning);
  vec3 duskZenith = mix(vec3(.27, .29, .58), vec3(.30, .50, .80), morning);
#endif

#if STYLE == 1
  duskHorizon = mix(mix(vec3(.98, .50, .55), vec3(1., .60, .12), side), mix(vec3(.70, .66, .92), vec3(1., .80, .40), side), morning);
  duskMiddle = mix(mix(vec3(.55, .22, .64), vec3(.95, .25, .36), side), mix(vec3(.50, .62, .95), vec3(1., .46, .56), side), morning);
  duskZenith = mix(vec3(.18, .08, .42), vec3(.20, .34, .78), morning);
#endif
  horizon = mix(mix(horizon, duskHorizon, dusk), nightHorizon, night);
  middle = mix(mix(middle, duskMiddle, dusk), nightMiddle, night);
  zenith = mix(mix(zenith, duskZenith, dusk), nightZenith, night);
  vec3 g = k < .45 ? mix(horizon, middle, smoothstep(0., 1., k / .45)) : mix(middle, zenith, smoothstep(0., 1., (k - .45) / .55));

#if STYLE == 2
  // 濡れた紙に落とした色が混ざる。夕方と朝は暖色と寒色が入り組み、昼は塗り残しの雲が抜ける
  vec3 at = d * vec3(2.6, 5.5, 2.6);
  float wet = noise(at) * .65 + noise(at * 2.7 + 5.) * .35;
  float cool = smoothstep(.45, .68, wet);
  g = mix(g, mix(vec3(.34, .36, .72), vec3(.52, .40, .72), side), cool * dusk * (1. - night) * .75);
  g = mix(g, vec3(.16, .34, .72), smoothstep(.5, .75, noise(at * 1.7 + 11.)) * (1. - dusk) * (1. - night) * smoothstep(.05, .5, d.y) * .7);
  g = mix(g, vec3(.98, .97, .93), smoothstep(.62, .72, wet) * (1. - dusk) * (1. - night) * (1. - overcast) * .8);
  g = mix(g, vec3(.20, .12, .42), cool * night * .5);
#endif

  float m = max(0., dot(d, trueSun));
  vec3 glow = lin(mix(vec3(1., .97, .8), vec3(1., .66, .36), dusk)) * (pow(m, 12.) * (.12 + .2 * dusk) + pow(m, 90.) * .25);
  float moonGlow = pow(max(0., dot(d, moonDir)), 40.) * .08 * night * smoothstep(-.05, .1, moonDir.y);
  outColor = vec4(cloudOver(lin(g) + glow * smoothstep(-.16, .02, trueSun.y) * (1. - overcast) + vec3(.35, .5, .9) * moonGlow), 1);
}`;

// Rayleigh 散乱と Mie 散乱の一回散乱
const SCATTERING = /* glsl */ `
${UNIFORMS}
uniform float elevation;
${DIRECTION}

vec2 raySphere(vec3 p, vec3 d, float r) {
  float b = dot(p, d), c = dot(p, p) - r * r, h = b * b - c;
  if (h < 0.) return vec2(1e9, -1e9);
  h = sqrt(h);
  return vec2(-b - h, -b + h);
}

vec3 scatter(vec3 d) {
  float R = 6371e3, A = 6471e3;
  vec3 p0 = vec3(0., R + 1200., 0.);
  vec2 ground = raySphere(p0, d, R);
  float T = raySphere(p0, d, A).y;
  if (ground.x > 0.) T = min(T, ground.x);
  vec3 betaR = vec3(5.8e-6, 13.5e-6, 33.1e-6);
  float betaM = 2.6e-6;
  vec3 sumR = vec3(0.), sumM = vec3(0.);
  float depthR = 0., depthM = 0., dt = T / 24.;
  for (int i = 0; i < 24; i++) {
    vec3 p = p0 + d * (float(i) + .5) * dt;
    float h = length(p) - R;
    float a = exp(-h / 8000.) * dt, b = exp(-h / 1200.) * dt;
    depthR += a;
    depthM += b;
    float L = raySphere(p, trueSun, A).y / 8., lightR = 0., lightM = 0.;
    for (int j = 0; j < 8; j++) {
      float height = max(0., length(p + trueSun * (float(j) + .5) * L) - R);
      lightR += exp(-height / 8000.) * L;
      lightM += exp(-height / 1200.) * L;
    }
    vec3 ozone = vec3(.65e-6, 1.88e-6, .085e-6);
    vec3 attenuation = exp(-(betaR * (depthR + lightR) + betaM * 1.1 * (depthM + lightM) + ozone * (depthR + lightR)));
    sumR += attenuation * a;
    sumM += attenuation * b;
  }
  float m = dot(d, trueSun), g = .76;
  float phaseR = 3. / (16. * 3.14159265) * (1. + m * m);
  float phaseM = 3. / (8. * 3.14159265) * ((1. - g * g) * (1. + m * m)) / ((2. + g * g) * pow(1. + g * g - 2. * g * m, 1.5));
  return 20. * (sumR * betaR * phaseR + sumM * betaM * min(phaseM, 3.)) + sumR * betaR * 1.2;
}

void main() {
  vec3 d = direction();
  float up = max(d.y, 0.);
  d.y = up * .95 + mix(.004, .055, smoothstep(.12, .5, elevation));
  vec3 color = scatter(normalize(d)) * mix(vec3(1.12, .74, .78), vec3(1.), smoothstep(.05, .45, elevation));
  // 散乱だけでは日が沈むと真っ黒になるので、月明かりの空を足す
  color += mix(vec3(.030, .058, .125), vec3(.006, .013, .042), pow(up, .5)) * night;
  // 一回散乱では薄明の空が実際より暗いので、青みを足す
  color += mix(vec3(.05, .065, .13), vec3(.018, .03, .085), up) * (1. - smoothstep(-.02, .2, elevation)) * (1. - night);
  color += vec3(.10, .15, .30) * pow(max(0., dot(d, moonDir)), 40.) * .35 * night * smoothstep(-.05, .1, moonDir.y);
  outColor = vec4(cloudOver(color), 1);
}`;

export function skyBakeSource(style: StyleId) {
  const realistic = style === 'realistic';
  return {
    size: realistic ? { width: 192, height: 96 } : { width: 256, height: 128 },
    defines: { STYLE: STYLES.indexOf(style) },
    fragmentShader: realistic ? SCATTERING : PAINTED,
  };
}
