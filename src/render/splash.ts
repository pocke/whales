import * as THREE from 'three';
import { waveHeight } from '../sim/terrainWaves';
import { SPLASH_LIFE, type Splash, type WaterFx } from '../sim/waterFx';
import { COMMON } from './glsl';
import { shader, type Lighting } from './material';
import { PASS_PARS, passOf } from './passageGlsl';
import { RIFT_CLIP_PARS } from './riftClip';
import { instances, particleGeometry, ringGrid, show, warmUpSamples } from './splashGeometry';
import { styleDefines, type StyleId } from './style';
import { createWaterDome } from './waterDome';

const DROPS = 150;
const MIST = 44;
const PATCHES = 2;
const BUBBLES = 40;
const CLOUDS = 10;
const PARTICLES = DROPS + MIST + PATCHES + BUBBLES + CLOUDS;
const COLLARS = 8;
const KINDS = { enter: 0, exit: 1, drip: 2 };

/** 白い水の色。三つの画の部品で揃える */
const WATER_PARS = /* glsl */ `
vec3 sprayWhite() { return sunColor * .8 + ambientColor * .85; }
vec3 sprayTint() { return mix(sprayWhite(), waterBright * waterLight() * 2., .55); }
float ringNoise(float angle, float frequency, float seed) { return noise3(vec3(cos(angle) * frequency, sin(angle) * frequency, seed)); }
/** 水面の泡を見るときの座標。ローポリは三角の升目ごとに同じ値にする */
vec2 foamPoint(vec2 p) {
#if STYLE == 1
  vec2 q = p / .9, i = floor(q), f = q - i;
  return (i + (f.x + f.y > 1. ? .68 : .32)) * .9;
#else
  return p;
#endif
}
`;

const particleVertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
${COMMON}
in vec2 corner;
in float particle;
/** xyz: 起きた場所、w: 経った秒数 */
in vec4 iPlace;
/** x: 体長、y: 強さ、z: 種類、w: 乱数の種 */
in vec4 iForm;
/** 体の通り抜け方 (passageGlsl.ts) */
in vec4 iPass;
${PASS_PARS}
out vec2 vUv, vMeters;
out vec3 vWorld;
out float vAlpha, vShape, vSeed, vAge;

void main() {
  int i = int(particle), seed = int(iForm.w);
  float h1 = hash2(ivec2(i, seed)), h2 = hash2(ivec2(i + 101, seed)), h3 = hash2(ivec2(i + 211, seed)), h4 = hash2(ivec2(i + 307, seed));
  // 角度と同じ乱数で大きさを決めると、大きい粒が一方向に固まる
  float h5 = hash2(ivec2(i + 409, seed));
  float size = iForm.x, power = iForm.y, kind = iForm.z;
  float t = iPlace.w;
  float root = sqrt(size);
  float angle = (floor(h1 * 11.) + .5 + (h4 - .5) * 1.7) / 11. * 6.2832 + iForm.w;
  vec2 around = vec2(cos(angle), sin(angle));
  vec3 center = iPlace.xyz, velocity = vec3(0.);
  float radius = 0., alpha = 0.;
  // 水の中のカメラには水面の上の水が見えないので、出るときの泡の半分は破る所にまとめる
  bool atHead = kind > .5 && i % 2 == 0;
  vShape = 0.;
  vAge = t;
  bool flat_ = false;
  float lift = 0.;
  if (kind > 1.5) {
    if (float(i) < 22. * power) {
      velocity = vec3(0., -12. * t - h3 * 2., 0.);
      center += vec3(around.x, 0., around.y) * size * .22 * sqrt(h2) - vec3(0., size * .08 * h4 + 6. * t * t + h3 * 2. * t, 0.);
      radius = .045 + .12 * h4 * h4;
      alpha = 1. - smoothstep(.8, 1.6, t);
    }
  } else if (i < ${DROPS}) {
    // 水へ飛び込むと、周りの王冠に遅れて、中央から柱が立つ
    bool column = kind < .5 && i < ${DROPS >> 2};
    // 出るときは、先の端から弾ける粒、胴の際から上がる粒、尾びれが跳ね上げる粒の順
    bool head = kind > .5 && i < ${DROPS >> 2};
    bool tail = kind > .5 && i >= ${DROPS - (DROPS >> 3)};
    float u = head ? 0. : tail ? 1. : hash2(ivec2(i + 503, seed));
    float span = abs(iPass.x), girth = passGirth(iPass, u);
    float grown = kind < .5 ? mix(1., .45 + .75 * u, passLong(iPass)) : head ? .9 : tail ? 1.3 : .35 + .35 * girth;
    float delay = column ? span + .1 + .18 * h4 : u * span + (head ? .05 : .18) * h4;
    float life = t - delay;
    float wide = burstGrowth(t, iPass);
    float up = root * (2. + 3.4 * power) * (column ? .7 + .75 * h2 : .25 + .85 * h2 * h2);
    if (kind > .5) up *= head ? 1.2 * mix(.5, 1., wide) : sqrt(girth);
    float out_ = root * (.3 + 2.1 * power) * (column ? .12 * h3 : (.2 + .8 * h3) * grown);
    float l = max(life, 0.);
    float drag = 1.6;
    float travel = (1. - exp(-drag * l)) / drag;
    float ring = column ? .03 * h3 : kind < .5 ? (.1 + .1 * h3) * grown : GIRTH_RATIO * girth * (.9 + .4 * h3);
    center.xz += around * (size * ring + out_ * travel) * (head ? wide : 1.) + (column ? vec2(0.) : passAt(iPass, u));
    center.y += up * l - 4.9 * l * l;
    velocity = vec3(around.x * out_ * exp(-drag * l), up - 9.8 * l, around.y * out_ * exp(-drag * l));
    float big = h5 * h5 * h5;
    radius = (.035 + .34 * big * big + .08 * h5) * (.55 + size * .045) * (.7 + .5 * power) * (1. - .5 * smoothstep(.4, 1.8, l));
    alpha = step(0., life) * step(delay, iPass.w) * (1. - smoothstep(.7 + .9 * h3, 1.4 + 1.1 * h3, l));
  } else if (i < ${DROPS + MIST}) {
    float u = hash2(ivec2(i + 503, seed));
    float life = t - u * abs(iPass.x) - .1 - .3 * h4;
    center.xz += passAt(iPass, u);
    float l = max(life, 0.);
    float travel = 1. - exp(-l * 1.4);
    center.xz += around * size * (.08 + .28 * h3 * travel * (.5 + power));
    center.y += root * (.4 + 1.7 * power) * (.2 + h2) * travel * 1.6 - (kind > .5 ? 3. : .5) * l * l;
    radius = size * (.025 + .035 * power) * (.5 + h5) * (1. + 1.3 * travel) * burstGrowth(t, iPass);
    alpha = step(0., life) * step(u * abs(iPass.x), iPass.w) * (.25 + .25 * power) * (1. - smoothstep(.4, kind > .5 ? 1.4 : 2.4, l));
    vShape = 1.;
  } else if (i < ${DROPS + MIST + PATCHES}) {
    float n = float(i - ${DROPS + MIST});
    float life = t - n * .25;
    flat_ = true;
    bool below = cameraPosition.y < waterLevel;
    // 深度だけは波の山より上 (下から見るときは波の谷より下) にする
    lift = below ? -.65 : .66 + .04 * n;
    center.y = 0.;
    radius = n < .5 ? size * (.3 + .25 * power) + .6 * sqrt(size * max(life, 0.)) : size * .25 + (.7 + .8 * power) * root * max(life, 0.);
    // 水面の泡の輪は、胴まで抜けるのに合わせて広がる。頭と同じ速さだと、まだ細い頭を覆い隠す
    radius *= 1.25 * burstGrowth(t * .4, iPass);
    alpha = step(0., life) * (1. - smoothstep(1.2, ${SPLASH_LIFE}. - n * .5 - .4, life)) * (.4 + .6 * power) * mix(1., .55, smoothstep(-.5, .5, waterLevel - cameraPosition.y));
    vShape = n < .5 ? 2. : 3.;
    vAge = max(life, 0.);
  } else if (i < ${DROPS + MIST + PATCHES + BUBBLES}) {
    float depth = size * (.1 + .7 * h2) * (.3 + power) * (kind < .5 ? 1. : .35);
    float u = atHead ? 0. : hash2(ivec2(i + 503, seed));
    float since = t - u * abs(iPass.x);
    float rise = (1.2 + 2.5 * h3) * max(since - .15, 0.);
    center.xz += around * size * (.04 + .22 * h4) * (1. + .15 * max(since, 0.)) * burstGrowth(t, iPass) + passAt(iPass, u);
    center.x += sin(t * 3. + h1 * 6.) * .2;
    center.y = min(-depth * smoothstep(0., .5, since) - .3 + rise, -.3);
    float big = h5 * h5 * h5;
    radius = .04 + .26 * big * min(size / 10., 1.5);
    alpha = step(0., since) * step(u * abs(iPass.x), iPass.w) * (1. - smoothstep(2., 4.5, since)) * step(center.y, -.35);
    vShape = 4.;
  } else {
    float depth = size * (.06 + .4 * h2) * (.3 + power) * (kind < .5 ? 1. : .4);
    float u = atHead ? 0. : hash2(ivec2(i + 503, seed));
    float since = max(t - u * abs(iPass.x), 0.);
    center.xz += around * size * (.02 + .14 * h4) * (1. + .5 * since) * burstGrowth(t, iPass) + passAt(iPass, u);
    center.y = min(-depth * smoothstep(0., .45, since) + .5 * since, -.6);
    radius = size * (.07 + .09 * h5) * (.4 + power) * (1. + .5 * since) * burstGrowth(t, iPass);
    alpha = step(.001, since) * step(u * abs(iPass.x), iPass.w) * (1. - smoothstep(.8, 3.2, since)) * .7;
    vShape = 5.;
  }
  vUv = corner;
  vSeed = h2;
  vec3 world = center;
  if (flat_) {
    world.xz += corner * radius;
    vMeters = corner * radius;
  } else {
    float distance_ = length(center - cameraPosition);
    radius = max(radius, distance_ * .0011);
    vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 top = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vec2 motion = vec2(dot(velocity, right), dot(velocity, top));
    float speed = length(motion);
    vec2 axis = speed > .5 ? motion / speed : vec2(0., 1.);
    float stretch = vShape < .5 ? min(speed * .028, radius * 7.) : 0.;
    vec2 offset = axis * corner.x * (radius + stretch) + vec2(-axis.y, axis.x) * corner.y * radius;
    world += right * offset.x + top * offset.y;
    if (vShape < .5) alpha *= mix(1., .7, stretch / (radius * 7.));
    vMeters = corner * radius;
  }
  vAlpha = alpha;
  vWorld = world;
  vec3 shown = world;
  // 泡そのものを持ち上げると、カメラが水面を越えた瞬間に上下の位置が跳ぶので、視線に沿って手前へ寄せる
  if (flat_ && lift * cameraPosition.y > 0.) {
    // カメラの高さまで寄せると、頂点が 1 点に潰れる
    float height = sign(lift) * min(abs(lift), abs(cameraPosition.y) * .8);
    shown = cameraPosition + (world - cameraPosition) * (1. - height / cameraPosition.y);
  }
  gl_Position = alpha > 0. ? projectionMatrix * viewMatrix * vec4(shown, 1.) : vec4(2., 2., 2., 1.);
  #include <logdepthbuf_vertex>
}`;

const particleFragment = /* glsl */ `
#include <logdepthbuf_pars_fragment>
${COMMON}
${RIFT_CLIP_PARS}
${WATER_PARS}
in vec2 vUv, vMeters;
in vec3 vWorld;
in float vAlpha, vShape, vSeed, vAge;
out vec4 outColor;

void main() {
  #include <logdepthbuf_fragment>
  float d = length(vUv);
  vec3 white = sprayWhite();
  vec3 color = white;
  float alpha;
  if (vShape < .5) {
    // 雫の形。後ろ (-x) へ細くなる
    vec2 q = vec2(vUv.x, vUv.y / max(.3, .72 + .28 * vUv.x));
    float r = length(q);
#if STYLE == 0
    alpha = (1. - smoothstep(.82, .96, r)) * .96;
    color = mix(sprayTint(), white * 1.08, smoothstep(-.3, .25, vUv.x + vUv.y * .5));
    color = mix(color, waterMid * waterLight() * 1.1, smoothstep(.56, .66, r));
#elif STYLE == 1
    float diamond = abs(vUv.x) + abs(vUv.y) * 1.15;
    alpha = (1. - smoothstep(.9, 1., diamond)) * .95;
    color = mix(sprayTint(), white * 1.08, step(0., vUv.y));
#else
    r += (noise3(vec3(vUv * 2.4, vSeed * 40.)) - .5) * .7;
    alpha = (1. - smoothstep(.45, 1., r)) * .7;
    color = mix(white, sprayTint() * .92, smoothstep(.35, .7, r));
#endif
    alpha *= smoothstep(-.1, .5, vWorld.y);
  } else if (vShape < 1.5) {
    float n = fbm3(vec3(vMeters * 4. / (1. + vAge * .6), vSeed * 40. + vAge * .6), 3);
    alpha = (1. - smoothstep(.1, 1., d)) * smoothstep(.3, .65, n) * 1.3;
#if STYLE == 1
    alpha = step(.3, alpha) * .45;
#elif STYLE == 0
    alpha = smoothstep(.2, .4, alpha) * .65;
#endif
    alpha *= smoothstep(0., 1.5, vWorld.y);
  } else if (vShape < 3.5) {
    float a = atan(vUv.y, vUv.x);
    float edge = 1. + (ringNoise(a, 2.6, vSeed * 30.) - .5) * .45 + (ringNoise(a, 9., vSeed * 7.) - .5) * .2;
    float r = d * edge;
    vec2 p = foamPoint(vMeters);
    float fine = noise3(vec3(p * 1.7, vAge * .35 + vSeed * 9.));
    float finer = noise3(vec3(p * 5.3, vAge * .5));
    float streak = noise3(vec3(cos(a) * 17., sin(a) * 17., r * 3.5 - vAge * .4 + vSeed * 20.));
    // 中心まで筋を通すと、集中線になる
    float spoke = .42 * smoothstep(.15, .65, r);
    float grain = streak * spoke + fine * (.36 + (.42 - spoke) * .6) + finer * (.22 + (.42 - spoke) * .4);
    float density;
    if (vShape < 2.5) {
      density = (1. - smoothstep(.2, .82, r)) * (1. - .55 * smoothstep(.5, 4., vAge));
    } else {
      // 外側は、途切れ途切れの弧
      float band = (r - .65) / .1;
      density = exp(-band * band) * smoothstep(.38, .62, ringNoise(a, 4., vSeed * 11. + vAge * .2)) * .75;
    }
    float threshold = .72 - .46 * density;
#if STYLE == 2
    alpha = smoothstep(threshold - .09, threshold + .09, grain) * (.55 + .45 * (1. - smoothstep(0., .2, grain - threshold)));
#else
    alpha = smoothstep(threshold - .02, threshold + .025, grain);
#endif
    alpha *= smoothstep(0., .08, density) * (1. - smoothstep(.86, 1., d)) * .86;
    color = mix(sprayTint(), white, smoothstep(threshold, threshold + .16, grain));
  } else if (vShape < 4.5) {
    // 泡は縁と、左上の光だけが見える
    float rim = smoothstep(.55, .85, d) * (1. - smoothstep(.9, 1., d));
    float shine = 1. - smoothstep(.1, .3, length(vUv - vec2(-.35, .35)));
    alpha = rim * .7 + shine * .8 + .08 * (1. - smoothstep(.8, 1., d));
    color = mix(white, waterBright * waterLight() * 2., .3) + waterLight() * .2;
    alpha *= smoothstep(0., .5, -vWorld.y);
  } else {
    float n = fbm3(vec3(vMeters * 1.3, vSeed * 40. + vAge), 3);
    float turn = vSeed * 6.2832;
    vec2 q = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * vMeters * 5.;
    ivec2 cell = ivec2(floor(q)) + int(vSeed * 4096.);
    vec2 jitter = vec2(hash2(cell), hash2(cell.yx + 31)) - .5;
    float grain = (1. - smoothstep(.1, .26, length(fract(q) - .5 - jitter * .5))) * step(.5, hash2(cell + 57));
    alpha = (1. - smoothstep(.15, 1., d + (n - .45) * .8)) * (smoothstep(.28, .7, n) * .7 + grain * .6);
    color = mix(sprayTint(), white, grain) * .85;
    alpha *= smoothstep(.2, 1.8, -vWorld.y);
  }
  alpha *= vAlpha;
  if (alpha < .006 || riftKept(vWorld) < 0.) discard;
  outColor = vec4(applyFog(color, vWorld), alpha);
}`;

const sheetVertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
${COMMON}
${WATER_PARS}
/** x: 一周の中の位置、y: 根元 0 から先端 1、z: 0 は王冠、1 は中央の柱 */
in vec3 grid;
in vec4 iPlace, iForm;
in vec4 iPass;
${PASS_PARS}
out vec3 vWorld;
out vec2 vGrid;
out float vAge, vFlow, vSeed, vColumn, vAlpha;

void main() {
  float size = iForm.x, power = iForm.y, kind = iForm.z;
  float seed = iForm.w;
  float column = grid.z;
  float span = abs(iPass.x);
  bool leaving = kind > .5;
  // 出るときの 0 は胴の際に引き上げられる水、1 は先の端で弾ける王冠。入るときの 1 は沈み切ってから立つ中央の柱
  bool skirt = leaving && column < .5;
  // 引き返した体では、そこで通り抜けが終わる
  float end = min(span, iPass.w);
  float passed = clamp(min(iPlace.w, iPass.w) / max(span, .01), 0., 1.);
  float t = iPlace.w - (leaving || column < .5 ? 0. : span + .1);
  float l = max(t, 0.);
  float v = grid.y;
  float a = grid.x * 6.2832 + seed;
  float root = sqrt(size);
  float scale = leaving ? .55 : mix(1., column < .5 ? .45 + .7 * passed : 1., passLong(iPass));
  float finger = ringNoise(a, 3.4, seed * 1.7);
  finger = finger * finger * 1.7 + ringNoise(a, 9., seed * 3.1) * .4;
  // 出るときの頭の冠は、横に広がらず上へ立つ
  float rise = root * (1.3 + 2.4 * power) * scale * (column > .5 ? (leaving ? 1.9 : 1.25) : 1.);
  float height = max(rise * l - 4.9 * l * l, 0.);
  float radius = column > .5 && !leaving
    ? size * (.055 - .035 * v) * (1. + .5 * finger * v) * (.5 + power)
    : size * scale * (.13 + .13 * (1. - exp(-l * 2.)) * (.5 + power) + v * v * (.04 + .09 * min(l, 1.2))) * (.85 + .25 * finger);
  float reach = column > .5 && !leaving ? .75 + .4 * finger : .3 + .8 * finger;
  float u = skirt ? passed : column < .5 ? passed : leaving ? 0. : .5;
  vec2 at = passAt(iPass, u);
  vAge = l;
  if (leaving && !skirt) radius *= burstGrowth(t, iPass);
  if (skirt) {
    float girth = passGirth(iPass, u);
    height = size * (.08 + .16 * power) * girth * smoothstep(0., .15, l) * (1. - smoothstep(end, end + .5, l));
    radius = size * GIRTH_RATIO * girth * (1.05 + .2 * v + .7 * v * v) * (.85 + .25 * finger);
    reach = .4 + .6 * finger;
    // 体が抜ける間は穴があかず、抜けてから崩れる
    vAge = .25 + max(l - end, 0.);
  }
  vec3 world = iPlace.xyz + vec3(cos(a) * radius + at.x, .45 + v * height * reach, sin(a) * radius + at.y);
  vWorld = world;
  vGrid = vec2(grid.x, v);
  vFlow = l;
  vSeed = seed;
  vColumn = leaving ? 0. : column;
  float born = column > .5 && !leaving ? step(span + .1, iPass.w) : 1.;
  vAlpha = born * step(0., t) * step(.05, height) * smoothstep(.1, .35, power) * step(kind, 1.5);
  gl_Position = vAlpha > 0. ? projectionMatrix * viewMatrix * vec4(world, 1.) : vec4(2., 2., 2., 1.);
  #include <logdepthbuf_vertex>
}`;

const sheetFragment = /* glsl */ `
#include <logdepthbuf_pars_fragment>
${COMMON}
${RIFT_CLIP_PARS}
${WATER_PARS}
in vec3 vWorld;
in vec2 vGrid;
in float vAge, vFlow, vSeed, vColumn, vAlpha;
out vec4 outColor;

void main() {
  #include <logdepthbuf_fragment>
  float a = vGrid.x * 6.2832;
  float v = vGrid.y;
  float n = noise3(vec3(cos(a) * 13., sin(a) * 13., v * 3.2 - vFlow * 3.5 + vSeed)) * .62
    + noise3(vec3(cos(a) * 34., sin(a) * 34., v * 11. - vFlow * 7.)) * .38;
  // 先と、時間が経った所から穴があく
  float threshold = .12 + .4 * v * v + .5 * smoothstep(.25, 1.5, vAge) - vColumn * .08;
  float body_ = smoothstep(threshold - .04, threshold + .06, n);
  float lace = 1. - smoothstep(.0, .14, n - threshold);
  vec3 white = sprayWhite();
  float foot = 1. - smoothstep(0., .14, v);
  vec3 color = mix(sprayTint(), white, clamp(lace + v * .5 + foot, 0., 1.));
  float alpha = body_ * mix(.42, .9, max(lace, foot));
  float fold = noise3(vec3(cos(a) * 7., sin(a) * 7., v * 1.6 - vFlow * 2. + vSeed + 5.));
#if STYLE == 0
  body_ = step(threshold, n);
  color = mix(sprayTint(), white * 1.05, step(.5, max(lace, max(foot, max(v, fold * 1.05 - .1)))));
  color = mix(color, waterMid * waterLight() * 1.1, 1. - step(threshold + .045, n));
  alpha = body_ * .85;
#elif STYLE == 1
  vec3 normal = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
  float facet = abs(dot(normal, normalize(sunDir + vec3(0., .4, 0.))));
  color = mix(sprayTint() * .9, white * 1.1, facet);
  alpha = step(threshold, n) * .78;
#else
  alpha = smoothstep(threshold - .12, threshold + .14, n) * (.4 + .4 * lace);
  color = mix(white, sprayTint() * .9, smoothstep(.02, .12, n - threshold) * (1. - smoothstep(.12, .2, n - threshold)));
#endif
  alpha *= vAlpha * (1. - smoothstep(.9, 1.9, vAge)) * (1. - smoothstep(.85, 1., v)) * smoothstep(1.5, 6., length(vWorld - cameraPosition));
  if (alpha < .01 || underwaterPixel(vWorld) || riftKept(vWorld) < 0.) discard;
  outColor = vec4(applyFog(color, vWorld), min(alpha, 1.));
}`;

const collarVertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
${COMMON}
${WATER_PARS}
/** x: 一周の中の位置、y: 体の際 0 から外 1 */
in vec3 grid;
/** xyz: 切り口の中心と波の高さ、w: 体の向き */
in vec4 iAt;
/** x: 長い方の半径、y: 短い方の半径、z: 泡立ち、w: 濃さ */
in vec4 iShape;
/** x: クジラの番号、y: 上へ抜ける勢い */
in vec4 iSeed;
out vec3 vWorld;
out vec2 vGrid, vMeters;
out float vAlpha, vChurn;

void main() {
  float a = grid.x * 6.2832;
  float v = grid.y;
  float churn = iShape.z;
  float front = max(cos(a), 0.), back = max(-cos(a), 0.);
  float ragged = ringNoise(a, 3., waterTime * .9 + iSeed.x * 7.3) + .5 * ringNoise(a, 8., waterTime * 1.7 + iSeed.x);
  // 上へ抜ける体は、後ろへ尾を引かない。引いた泡が持ち上がると、横に広い山になる
  float level = 1. - iSeed.y;
  float spread = v * (.35 + 1.1 * ragged) * (.6 + churn * level);
  // 泳ぐ後ろへ、泡が尾を引く
  vec2 local = vec2(cos(a) * iShape.x * (1.02 + spread * (.7 + 2.2 * back * churn * level)), sin(a) * iShape.y * (1.08 + spread));
  vec2 forward = vec2(cos(iAt.w), sin(iAt.w));
  vec2 flat_ = forward * local.x + vec2(-forward.y, forward.x) * local.y;
  float bulge = (.15 + iShape.y * .4 * churn) * (1. + .9 * front * churn) * (.6 + .5 * ragged);
  float fall = 1. - v;
  bulge += iSeed.y * iShape.y * (.5 + .9 * ragged);
  vec3 world = vec3(iAt.x + flat_.x, iAt.y + .06 + bulge * fall * fall, iAt.z + flat_.y);
  vWorld = world;
  vMeters = flat_;
  vGrid = vec2(grid.x, v);
  vAlpha = iShape.w;
  vChurn = churn;
  // 体の水面下の部分は深度を水面に書くので、手前の半分はそれより前に出す。奥の半分は出すと背中を覆う
  vec3 shown = world;
  if (dot(flat_, cameraPosition.xz - iAt.xz) > 0. && world.y < .66 && cameraPosition.y > .7) shown = cameraPosition + (world - cameraPosition) * ((.66 - cameraPosition.y) / (world.y - cameraPosition.y));
  gl_Position = projectionMatrix * viewMatrix * vec4(shown, 1.);
  #include <logdepthbuf_vertex>
}`;

const collarFragment = /* glsl */ `
#include <logdepthbuf_pars_fragment>
${COMMON}
${RIFT_CLIP_PARS}
${WATER_PARS}
in vec3 vWorld;
in vec2 vGrid, vMeters;
in float vAlpha, vChurn;
out vec4 outColor;

void main() {
  #include <logdepthbuf_fragment>
  float v = vGrid.y;
  vec2 p = foamPoint(vMeters);
  float grain = noise3(vec3(p * 1.5, waterTime * 1.3)) * .55 + noise3(vec3(p * 4.7, waterTime * 2.1)) * .45;
  // 際は泡が詰まっていて、外は途切れる
  float density = (1. - smoothstep(0., .9, v)) * (.25 + .75 * vChurn);
  float threshold = .78 - .55 * density;
  float a = vGrid.x * 6.2832;
  vec3 view = normalize(vWorld - cameraPosition);
  // 盛り上がった水は、空を映して光る
  float swell = (1. - v) * (1. - v) * smoothstep(0., .25, v);
#if STYLE == 2
  float foam = smoothstep(threshold - .1, threshold + .1, grain);
#else
  float foam = smoothstep(threshold - .02, threshold + .025, grain);
#endif
  vec3 water = mix(sprayTint() * .8, skyColor(vec3(view.x, abs(view.y) + .15, view.z)), .45);
  vec3 color = mix(water, sprayWhite(), foam);
  float alpha = max(foam * smoothstep(0., .1, density) * .92, swell * .42) * (1. - smoothstep(.8, 1., v)) * vAlpha;
  if (alpha < .01 || underwaterPixel(vWorld) || riftKept(vWorld) < 0.) discard;
  outColor = vec4(applyFog(color, vWorld), alpha);
}`;

function effectMaterial(lighting: Lighting, style: StyleId, vertexShader: string, fragmentShader: string) {
  return shader({
    defines: styleDefines(style),
    uniforms: { ...lighting },
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

function passInstances(geometry: THREE.InstancedBufferGeometry, count: number) {
  const attribute = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('iPass', attribute);
  return attribute;
}

/** 水しぶき、王冠と水柱、水面の泡、体の周りの盛り上がり、泡、滴る水。写実は realisticSplash.ts が描く */
export function createSplash(lighting: Lighting, style: StyleId, fx: WaterFx) {
  const spray = particleGeometry(PARTICLES);
  const sprays = instances(spray, ['iPlace', 'iForm'], fx.splashes.length);
  const passes = passInstances(spray, fx.splashes.length);
  const columns = style === 'lowPoly' ? 22 : 64;
  const sheet = ringGrid(columns, style === 'lowPoly' ? 4 : 8, 2);
  const sheets = instances(sheet, ['iPlace', 'iForm'], fx.splashes.length);
  const sheetPasses = passInstances(sheet, fx.splashes.length);
  const dome = createWaterDome(lighting, style, fx);
  const collar = ringGrid(style === 'lowPoly' ? 18 : 48, style === 'lowPoly' ? 3 : 5, 1);
  const collars = instances(collar, ['iAt', 'iShape', 'iSeed'], COLLARS);

  // 水面の泡を含む粒を先に描く。後に描くと、泡が王冠を塗りつぶす
  const meshes = [
    new THREE.Mesh(spray, effectMaterial(lighting, style, particleVertex, particleFragment)),
    new THREE.Mesh(collar, effectMaterial(lighting, style, collarVertex, collarFragment)),
    new THREE.Mesh(sheet, effectMaterial(lighting, style, sheetVertex, sheetFragment)),
  ];
  meshes.forEach((mesh, i) => {
    mesh.frustumCulled = false;
    mesh.visible = false;
    // 雲の層 (clouds.ts の 1 と 2) より後に描く
    mesh.renderOrder = 3 + i;
  });
  const object = new THREE.Group().add(...meshes, dome.mesh);

  const put = (array: Float32Array, index: number, splash: Splash, origin: { x: number; z: number }) => {
    const at = index * 8;
    array[at] = splash.x - origin.x;
    array[at + 1] = splash.y;
    array[at + 2] = splash.z - origin.z;
    array[at + 3] = fx.time - splash.start;
    array[at + 4] = splash.size;
    array[at + 5] = splash.strength;
    array[at + 6] = KINDS[splash.kind];
    array[at + 7] = splash.seed;
  };

  return {
    object,
    warmUpTargets: () => warmUpSamples([...meshes, dome.mesh]),
    draw(origin: { x: number; z: number }, time: number) {
      let count = 0;
      let crowns = 0;
      for (const splash of fx.splashes) {
        if (splash.start < 0) continue;
        passes.array.set(passOf(splash), count * 4);
        put(sprays.array, count++, splash, origin);
        if (splash.kind === 'drip' || fx.time - splash.start >= splash.span + 2.5) continue;
        sheetPasses.array.set(passOf(splash), crowns * 4);
        put(sheets.array, crowns++, splash, origin);
      }
      passes.needsUpdate = sheetPasses.needsUpdate = true;
      dome.draw(origin, time);
      show(meshes[0], spray, sprays.buffer, count);
      show(meshes[2], sheet, sheets.buffer, crowns);
      const around = Math.min(fx.collars.length, COLLARS);
      for (let i = 0; i < around; i++) {
        const c = fx.collars[i];
        collars.array.set([c.x - origin.x, waveHeight(c.x, c.z, time), c.z - origin.z, c.yaw, c.long, c.wide, c.churn, c.opacity, c.id, c.lift], i * 12);
      }
      show(meshes[1], collar, collars.buffer, around);
    },
  };
}
