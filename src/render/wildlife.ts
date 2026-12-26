import * as THREE from 'three';
import { FADE_FROM, FADE_TO, RIVER_POINTS, RIVER_STEP, riverWake, WAKE_POINTS } from '../sim/river';
import { BIRDS, NEAR, type Wildlife } from '../sim/wildlife';
import { QUALITY, type CurrentQuality } from '../settings/quality';
import { smoothstep } from '../sim/math';
import { COMMON } from './glsl';
import { shader, type Lighting } from './material';
import { REALISTIC_FRAGMENT, realisticBirdGeometry, realisticFishGeometry } from './realisticCreatures';
import { BIRD_COLORS, BIRD_MARK, storybookBirdGeometry } from './storybookBird';
import { RIFT_CLIP_PARS } from './riftClip';
import { styleDefines, type StyleId } from './style';

/** 画質が高いときの、川 1 本の魚の数 */
const FISH = 200;

const lightingPars = /* glsl */ `
${COMMON}
${RIFT_CLIP_PARS}
in vec3 vWorld, vColor;
in float vGlint, vSharp;
#if STYLE == 3
in float vBird;
#endif
out vec4 outColor;
#if STYLE == 3
${REALISTIC_FRAGMENT}
#endif

void main() {
  #include <logdepthbuf_fragment>
#if STYLE == 3
  vec3 normal = normalize(vNormal);
  vec3 toEye = normalize(cameraPosition - vWorld);
  // 胴は外向きの法線のまま塗る。視線との向きで裏返すと、輪郭に点線が出る。薄いひれだけ裏を返す
  if (vBird < .5 && vPart.x > .5 && !gl_FrontFacing) normal = -normal;
  vec3 color = vBird > .5 ? birdColor(normal) : fishColor(normal, toEye, vColor);
#else
  vec3 normal = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
  vec3 toEye = normalize(cameraPosition - vWorld);
  if (dot(normal, toEye) < 0.) normal = -normal;
  float facing = max(dot(normal, sunDir), 0.);
#if STYLE == 0
  // 影を付けず、塗り絵のように平らに塗る
  vec3 color = vColor * (sunColor * .7 + ambientColor);
#elif STYLE == 1
  vec3 color = vColor * (sunColor * (.25 + .8 * facing) + ambientColor * (.7 + .3 * normal.y));
#else
  float pigment = noise3(vWorld * 1.7);
  // 斜めから見た縁に絵の具が溜まり、面の中は紙の白が透ける
  float edge = 1. - abs(dot(normal, toEye));
  vec3 color = mix(vColor, vec3(.93, .9, .84), smoothstep(.45, .8, pigment) * .35) * (1. - .35 * edge * edge);
  color *= sunColor * (.55 + .3 * facing) + ambientColor;
#endif
  // 鱗が光る瞬間は、体の色より明るい
  color += (sunColor * 1.1 + ambientColor * .6) * vGlint;
#endif
  float kept = riftKept(vWorld);
  if (kept < 0.) discard;
  color += riftGlow(kept);
  // 霞に溶け切ると、遠くの群れの形が分からなくなる
  float sharp = underwaterPixel(vWorld) || hiddenBySurface(vWorld) ? 0. : vSharp * (1. - cameraCloud);
  outColor = vec4(mix(applyFog(color, vWorld), color, sharp), 1.);
}`;

const fragmentShader = /* glsl */ `
#include <logdepthbuf_pars_fragment>
${lightingPars}`;

const vertexHead = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
${COMMON}
out vec3 vWorld, vColor;
out float vGlint, vSharp;
#if STYLE == 3
in vec3 part;
out vec3 vPart;
out vec3 vNormal;
out float vBird;
#endif
`;

const birdVertex = /* glsl */ `
${vertexHead}
uniform float time;
/** xyz: 位置、w: 進む向き */
in vec4 iPlace;
/** 翼の付け根からの遠さ (0〜1) */
in float wing;
in float iPhase, iShow;
#if STYLE == 0
/** 色分け。storybookBird.ts の BIRD_MARK */
in float mark;
#endif

void main() {
  vec3 p = position;
  // 羽ばたきと滑空を繰り返す
  float beating = smoothstep(.1, .6, sin(time * (.4 + .2 * iPhase) + iPhase * 13.));
  float rate = time * (3.4 + 1.2 * fract(iPhase * 7.)) + iPhase * 6.2832;
  float beat = sin(rate) * beating;
#if STYLE == 3
  // 付け根から打ち下ろし、翼の先ほど遅れてしなる
  float tipBeat = sin(rate - 1.3) * beating;
  p.y += wing * (beat * .55 + .12 * (1. - beating)) + wing * wing * (tipBeat * .75 + .2 * (1. - beating));
  p.y += .05 * beating * sin(rate + 2.);
  float glide = 1. - beating;
  // wing は付け根 (.18) から先までを 2.12 で割った値
  // M の字の曲げの傾きも含める
  float slope = (beat * .55 + .12 * glide + 2. * wing * (tipBeat * .75 + .2 * glide) + .9 - 2.3 * wing) / 2.12 * step(.18, abs(position.z)) * sign(position.z);
  vec3 n = normalize(normal - vec3(0., 0., normal.y * slope));
  vPart = part;
  vBird = 1.;
#else
  p.y += wing * wing * (beat * 1.1 + .25 * (1. - beating));
#endif
#if STYLE == 0
  p *= 1.35;
#else
  // 翼の幅を広げ、ゆっくり左右に傾けて、後ろからでも翼の形が見えるようにする
  float winged = smoothstep(0., .1, wing);
  float chord = 1. + .9 * winged * (1. - .5 * wing);
  p.x *= chord;
#if STYLE == 3
  n.x /= chord;
#endif
#endif
#if STYLE != 0
  // 翼の形が M の字に見えるように、付け根は上げて先は下げる
  p.y += winged * (.9 * wing - 1.15 * wing * wing);
#endif
  // 頭を上げて、下から見上げる相手に翼の面を向ける
  mat2 nose = mat2(.94, .34, -.34, .94);
  p.xy = nose * p.xy;
  float roll = sin(time * .45 + iPhase * 6.2832) * (STYLE == 0 ? .2 : .45);
  mat2 bank = mat2(cos(roll), sin(roll), -sin(roll), cos(roll));
  p.yz = bank * p.yz;
  float heading = iPlace.w;
#if STYLE == 0
  // 真後ろからは頭もくちばしも見えないので、後ろから見える鳥は体を斜めに向ける。いつも同じだけ回すと、ほかの向きから横滑りして見える
  vec2 sight = iPlace.xz - cameraPosition.xz;
  float seen = mod(iPlace.w - atan(sight.y, sight.x) + PI, 2. * PI) - PI;
  heading += .75 * smoothstep(-.7, -.1, seen) * (1. - smoothstep(0., 1.2, seen));
#endif
  float c = cos(heading), s = sin(heading);
#if STYLE == 3
  n.xy = nose * n.xy;
  n.yz = bank * n.yz;
  vNormal = vec3(n.x * c - n.z * s, n.y, n.x * s + n.z * c);
#endif
  vec3 turned = vec3(p.x * c - p.z * s, p.y, p.x * s + p.z * c);
  // 追い越すときにカメラの目の前を通る鳥は、画面を覆わないように縮める
  float range = distance(iPlace.xyz, cameraPosition);
  // 遠くの鳥は、大きさが 0 になる距離の手前で拡大をやめて、点のように小さくしておく
  float far = mix(clamp(range / 48., 1., 2.6), 1., smoothstep(150., ${FADE_FROM}., range)) * smoothstep(5., 18., range);
  vec4 world = vec4(iPlace.xyz + turned * far * iShow, 1.);
  vWorld = world.xyz;
#if STYLE == 0
  vec3 colors[${BIRD_COLORS.length}] = vec3[](${BIRD_COLORS.map((color) => `vec3(${color.map((v) => v.toFixed(3)).join(', ')})`).join(', ')});
  vec3 dark = colors[${BIRD_MARK.tip}];
  vColor = colors[int(mark + .5)];
#elif STYLE == 1
  vec3 body = vec3(.95, .93, .88), dark = vec3(.62, .13, .1);
  vColor = wing > .3 ? dark : body;
#elif STYLE == 2
  vec3 body = vec3(.62, .66, .76), dark = vec3(.08, .1, .24);
  // 夜空は濃紺なので、夜は月明かりより明るく塗る
  float night = 1. - smoothstep(.25, .6, dot(sunColor * .7 + ambientColor, vec3(1. / 3.)));
  body = mix(body, vec3(2.4), night);
  dark = mix(dark, vec3(1.9, 2., 2.3), night);
  vColor = mix(body, dark, smoothstep(.1, .45, wing));
#else
  // 色は画素ごとに塗る。遠くの鳥は vSharp の分だけ霞を弱める
  vColor = vec3(0.);
#endif
  float away = smoothstep(120., 420., distance(iPlace.xyz, cameraPosition));
#if STYLE != 3
  vColor = mix(vColor, dark, away * .85);
#endif
  vSharp = away * .4;
  vGlint = 0.;
  gl_Position = projectionMatrix * viewMatrix * world;
  #include <logdepthbuf_vertex>
}`;

const fishVertex = /* glsl */ `
${vertexHead}
uniform float time;
/** 川の道筋。sim/river.ts の path */
uniform vec3 path[${RIVER_POINTS}];
/** x: 帯の先頭 (path の始まりからの弧長)、y: 帯の長さ、z: 流れる速さ、w: path の始まりの弧長 (2000 で割った余り) */
uniform vec4 flow;
uniform float warm;
/** xyz: プレイヤーがこれから通る場所、今いる場所、通ってきた場所。w: よける強さ */
uniform vec4 wake[${WAKE_POINTS}];
/** プレイヤーの通り道から魚が空ける幅 */
uniform float room;
/** xyz: ほかのクジラの位置、w: 体長。axes はクジラの向き */
uniform vec4 whales[${NEAR}];
uniform vec2 axes[${NEAR}];
in float iFish;
#if STYLE != 3
/** 目の白目は 1、瞳は 2 */
in float mark;
#endif

/** 弧長 s の道筋の点と向き。sim/river.ts の riverPoint と同じ式 */
vec3 course(float s, out vec3 tangent) {
  float at = clamp(s / ${RIVER_STEP}., 1., ${RIVER_POINTS - 2}.);
  int i = min(int(at), ${RIVER_POINTS - 3});
  float t = at - float(i);
  vec3 a = path[i - 1], b = path[i], c = path[i + 1], d = path[i + 2];
  vec3 m = c - a, n = 2. * a - 5. * b + 4. * c - d, o = 3. * (b - c) + d - a;
  tangent = normalize(m + t * (2. * n + 3. * t * o));
  return b + .5 * t * (m + t * (n + t * o));
}

/**
 * 番号の魚が、今から later 秒後にいる場所。h は帯の中の前後と断面の位置、k は魚ごとの揺れ。
 * along は帯の先頭からの弧長
 */
vec3 swim(vec4 h, vec4 k, float later, out float along) {
  float t = time + later;
  // 帯の両端ほどまばらにする
  float u = mix(h.x, .5 - sin(asin(1. - 2. * h.x) / 3.), .7);
  u += .012 * sin(u * 55.) + .007 * sin(u * 131. + 2.);
  along = -u * flow.y + 7. * sin(t * (.12 + .12 * h.y) + k.x * 6.2832) + 3. * sin(t * .37 + k.y * 6.2832);
  float s = flow.x + flow.z * later + along;
  vec3 tangent;
  vec3 center = course(s, tangent);
  vec3 right = normalize(cross(tangent, vec3(0., 1., 0.)));
  vec3 up = cross(right, tangent);
  // 幅と厚みは場所で決まる。波の数は 2000m で割り切れる
  float w = (s + flow.w) * (6.2831853 / 2000.);
  float wide = 8.5 + 3. * sin(w * 8.) + 1.5 * sin(w * 19. + 1.);
  float thick = 3.4 + 1.1 * sin(w * 12. + 2.) + .5 * sin(w * 26.);
  float angle = h.z * 6.2832, radius = sqrt(h.w);
  float side = cos(angle) * radius + .3 * sin(t * (.17 + .12 * k.z) + k.w * 40.);
  float rise = sin(angle) * radius + .25 * sin(t * (.23 + .1 * k.w) + k.z * 23.);
  side = side * .85 + .35 * sin(u * 31. + 1.);
  rise = rise * .85 + .4 * sin(u * 23. + t * .11);
  float lane = side * wide;
  // ところどころで 2 筋に分かれて、また合わさる
  lane += clamp(side * 4., -1., 1.) * max(sin(w * 5. + 4.) - .55, 0.) * 16.;
  float lift = rise * thick;
  // 縁の数匹は、はぐれてまた戻る
  if (k.x > .92) {
    float out_ = pow(max(sin(t * .17 + k.y * 30.), 0.), 3.) * 8.;
    // side や rise は 0 をまたぐので、はぐれる向きは魚ごとに変わらない angle で決める
    lane += sign(cos(angle)) * out_;
    lift += sign(sin(angle)) * out_ * .3;
  }
  return center + right * lane + up * lift;
}

/**
 * 線や体の軸からのずれ off を、外へ reach だけ広げる向き。off の向きをそのまま正規化すると、
 * 線の上を通る魚が反対側へ跳ぶので、上下の逃げ先 up を足して、中心の近くはなだらかにする
 */
vec3 aside(vec3 off, float up, float reach) {
  vec3 d = off + vec3(0., up * reach * .5, 0.);
  return d / sqrt(dot(d, d) + reach * reach * .12) * reach;
}

/** プレイヤーの通り道と、ほかのクジラの体からよける */
vec3 dodge(vec3 p, float up) {
  float strength = 0., sum = 0.;
  vec3 from = vec3(0.);
  for (int i = 0; i < ${WAKE_POINTS - 1}; i++) {
    vec4 a = wake[i], b = wake[i + 1];
    vec3 step_ = b.xyz - a.xyz;
    float k = clamp(dot(p - a.xyz, step_) / max(dot(step_, step_), 1e-4), 0., 1.);
    vec3 off = p - a.xyz - step_ * k;
    float f = mix(a.w, b.w, k) * exp(-dot(off, off) / (room * room));
    float f2 = f * f, share = f2 * f2;
    from += off * share;
    sum += share;
    strength = max(strength, f);
  }
  if (sum > 0.) p += aside(from / sum, up, room) * strength;
  for (int i = 0; i < ${NEAR}; i++) {
    float size = whales[i].w;
    if (size <= 0.) continue;
    vec3 axis = vec3(axes[i].x, 0., axes[i].y);
    vec3 off = p - whales[i].xyz;
    off -= axis * clamp(dot(off, axis), -size * .5, size * .5);
    float keep = size * .3 + 2.5;
    p += aside(off, up, keep) * exp(-dot(off, off) / (keep * keep));
  }
  return p;
}

void main() {
  int fish = int(iFish), river = int(warm);
  vec4 h = vec4(hash2(ivec2(fish, river)), hash2(ivec2(fish + 331, river)), hash2(ivec2(fish + 661, river)), hash2(ivec2(fish + 997, river)));
  vec4 k = vec4(hash2(ivec2(fish + 1327, river)), hash2(ivec2(fish + 1663, river)), hash2(ivec2(fish + 1993, river)), hash2(ivec2(fish + 2333, river)));
  float along, later;
  vec3 here = swim(h, k, 0., along);
  vec3 forward = normalize(swim(h, k, .25, later) - here);
  forward = normalize(forward + vec3(sin(time * .9 + k.x * 40.), .4 * sin(time * .7 + k.y * 40.), cos(time * .8 + k.z * 40.)) * .13);
  vec3 side = normalize(cross(forward, vec3(0., 1., 0.)) + vec3(0., 0., 1e-4));
  vec3 up = cross(side, forward);
  vec3 center = dodge(here, k.z < .5 ? -1. : 1.);
  vec3 p = position;
  float away = distance(center, cameraPosition);
  // プレイヤーから遠くの魚は点より小さくする。sim はこの先で川を置き直す
  float size = (1.8 + 1.3 * k.y * k.y + .2 * k.w) * mix(clamp(away / 30., 1., 2.2), 1., smoothstep(150., ${FADE_FROM}., away)) * smoothstep(3., 12., away) * (1. - smoothstep(${FADE_FROM}., ${FADE_TO}., distance(center, wake[1].xyz)));
#if STYLE == 3
  float wave = time * (6. + 2. * h.y) + h.y * 6.2832 + p.x * 6.;
  float reach = .5 - p.x;
  p.z += sin(wave) * .11 * reach * reach;
  float slope = .11 * (6. * cos(wave) * reach * reach - 2. * sin(wave) * reach);
  vec3 n = normalize(normal - vec3(normal.z * slope, 0., 0.));
  // 光る帯が通る間は体を傾けて、脇腹の銀色を返す
  float roll = sin(time * 1.7 + h.x * 40.) * .3 + pow(max(sin(along * .21 + h.z * 3. - time * 1.2), 0.), 6.) * .9;
  n.yz = mat2(cos(roll), sin(roll), -sin(roll), cos(roll)) * n.yz;
  p.yz = mat2(cos(roll), sin(roll), -sin(roll), cos(roll)) * p.yz;
  // 背丈を引き伸ばすぶん、法線の上下は縮める
  vNormal = forward * n.x + up * n.y / 1.45 + side * n.z;
  vPart = part;
  vBird = 0.;
#else
  // 尾を振る
  p.z += sin(time * 5. + h.y * 6.2832 + p.x * 4.) * .14 * max(-p.x, 0.);
#endif
  vec4 world = vec4(center + (forward * p.x + up * p.y * (STYLE == 3 ? 1.45 : 1.25) + side * p.z) * size, 1.);
  vWorld = world.xyz;
  bool above = position.y > .02;
  // 空と海のどちらの前でも浮くように、暖かい色にする
#if STYLE == 0
  vColor = warm > .5 ? (above ? vec3(.92, .2, .12) : vec3(1., .62, .2)) : (above ? vec3(.95, .55, .02) : vec3(1., .88, .25));
  if (position.x < -.3) vColor = warm > .5 ? vec3(.7, .08, .2) : vec3(.9, .3, .05);
#elif STYLE == 1
  vColor = warm > .5 ? (above ? vec3(.85, .16, .24) : vec3(.98, .55, .35)) : (above ? vec3(.95, .45, .04) : vec3(1., .8, .3));
#elif STYLE == 2
  vColor = warm > .5 ? (above ? vec3(.68, .16, .16) : vec3(.9, .5, .34)) : (above ? vec3(.78, .38, .05) : vec3(.94, .72, .26));
#else
  vColor = warm > .5 ? vec3(.05, .17, .11) : vec3(.025, .13, .19);
#endif
#if STYLE != 3
  if (mark > .5) vColor = mark > 1.5 ? vec3(.02) : vec3(.97);
#endif
  // 光る帯が流れに沿って走る
  vSharp = 0.;
  vGlint = pow(max(sin(along * .21 + h.z * 3. - time * 1.2), 0.), 24.) * (STYLE == 3 ? 1. : .35);
  gl_Position = projectionMatrix * viewMatrix * world;
  #include <logdepthbuf_vertex>
}`;

/** 翼の付け根からの遠さ (0〜1) */
function wingOf(geometry: THREE.BufferGeometry) {
  const position = geometry.getAttribute('position');
  const span = Float32Array.from({ length: position.count }, (_, i) => Math.max(0, (Math.abs(position.getZ(i)) - 0.18) / 2.12));
  return new THREE.BufferAttribute(span, 1);
}

/** +x が前。胴は 2 枚の菱形、翼は左右の三角形 2 枚ずつ */
function birdGeometry() {
  const nose = [0.9, 0, 0];
  const tail = [-0.9, 0.02, 0];
  const back = [0, 0.2, 0];
  const belly = [0, -0.2, 0];
  const left = [0, 0, -0.18];
  const right = [0, 0, 0.18];
  const triangles = [
    [nose, back, left],
    [nose, right, back],
    [nose, left, belly],
    [nose, belly, right],
    [tail, left, back],
    [tail, back, right],
    [tail, belly, left],
    [tail, right, belly],
  ];
  const wings = [-1, 1].flatMap((side) => {
    const front = [0.35, 0.02, side * 0.15];
    const rear = [-0.25, 0.02, side * 0.15];
    const elbow = [0.25, 0.03, side * 1.2];
    const trailing = [-0.2, 0.03, side * 1.1];
    const tip = [-0.45, 0.03, side * 2.3];
    return [
      [front, elbow, rear],
      [rear, elbow, trailing],
      [elbow, tip, trailing],
    ];
  });
  const vertices = [...triangles, ...wings].flat();
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices.flat(), 3));
  return geometry;
}

/** +x が前。紡錘形の胴と、二又の尾びれと、両側の目 */
function fishGeometry() {
  const nose = [0.5, 0, 0];
  const root = [-0.3, 0, 0];
  // 胴は前と後ろの 2 つの輪で丸くする
  const ring = (x: number, height: number, width: number) => [
    [x, height, 0],
    [x, 0, width],
    [x, -height * 0.9, 0],
    [x, 0, -width],
  ];
  const front = ring(0.28, 0.16, 0.075);
  const back = ring(-0.06, 0.18, 0.085);
  const body = front.flatMap((a, i) => {
    const j = (i + 1) % 4;
    return [
      [nose, a, front[j]],
      [a, back[i], front[j]],
      [front[j], back[i], back[j]],
      [root, back[j], back[i]],
    ];
  });
  const fin = [
    [root, [-0.62, 0.28, 0], [-0.44, 0, 0]],
    [root, [-0.44, 0, 0], [-0.62, -0.28, 0]],
  ];
  const diamond = (x: number, y: number, z: number, r: number) => {
    const [front, top, back, bottom] = [[x + r, y, z], [x, y + r, z], [x - r, y, z], [x, y - r, z]];
    return [
      [front, top, back],
      [front, back, bottom],
    ];
  };
  const sides = [-1, 1];
  const white = sides.flatMap((side) => diamond(0.29, 0.025, side * 0.062, 0.065));
  const pupil = sides.flatMap((side) => diamond(0.305, 0.025, side * 0.066, 0.034));
  const triangles = [...body, ...fin, ...white, ...pupil];
  const marks = triangles.flatMap((_, i) => {
    const mark = i < body.length + fin.length ? 0 : i < body.length + fin.length + white.length ? 1 : 2;
    return [mark, mark, mark];
  });
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(triangles.flat(2), 3));
  geometry.setAttribute('mark', new THREE.Float32BufferAttribute(marks, 1));
  return geometry;
}

export function createWildlifeView(lighting: Lighting, style: StyleId, wildlife: Wildlife, quality: CurrentQuality = () => QUALITY.high) {
  const material = (vertexShader: string, uniforms: Record<string, THREE.IUniform>) =>
    shader({
      defines: styleDefines(style),
      uniforms: { ...lighting, ...uniforms },
      vertexShader,
      fragmentShader,
      side: THREE.DoubleSide,
    });

  const realistic = style === 'realistic';
  const count = wildlife.flocks.length * BIRDS;
  const storybook = style === 'pictureBook';
  const birds = realistic ? realisticBirdGeometry() : storybook ? storybookBirdGeometry() : birdGeometry();
  const places = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(THREE.DynamicDrawUsage);
  birds.setAttribute('iPlace', places);
  if (!storybook) birds.setAttribute('wing', wingOf(birds));
  birds.setAttribute('iPhase', new THREE.InstancedBufferAttribute(Float32Array.from({ length: count }, (_, i) => (i * 0.618) % 1), 1));
  const shows = new THREE.InstancedBufferAttribute(new Float32Array(count), 1).setUsage(THREE.DynamicDrawUsage);
  birds.setAttribute('iShow', shows);
  birds.instanceCount = count;
  const birdTime = { value: 0 };
  const birdMesh = new THREE.Mesh(birds, material(birdVertex, { time: birdTime }));

  const fish = realistic ? realisticFishGeometry() : fishGeometry();
  fish.setAttribute('iFish', new THREE.InstancedBufferAttribute(Float32Array.from({ length: FISH }, (_, i) => i), 1));
  const shared = {
    time: { value: 0 },
    wake: { value: Array.from({ length: WAKE_POINTS }, () => new THREE.Vector4()) },
    room: { value: 0 },
    whales: { value: Array.from({ length: NEAR }, () => new THREE.Vector4()) },
    axes: { value: Array.from({ length: NEAR }, () => new THREE.Vector2()) },
  };
  const rivers = wildlife.rivers.map((_, i) => {
    const uniforms = {
      ...shared,
      path: { value: Array.from({ length: RIVER_POINTS }, () => new THREE.Vector3()) },
      flow: { value: new THREE.Vector4() },
      warm: { value: i % 2 },
    };
    const mesh = new THREE.Mesh(i === 0 ? fish : fish.clone(), material(fishVertex, uniforms));
    return { mesh, uniforms, born: -1 };
  });

  const meshes = [birdMesh, ...rivers.map((river) => river.mesh)];
  const object = new THREE.Group().add(...meshes);
  for (const mesh of meshes) mesh.frustumCulled = false;

  return {
    object,
    warmUpTargets: () =>
      [birdMesh, rivers[0].mesh].map((mesh) => {
        const sample = mesh.geometry.clone();
        sample.instanceCount = 1;
        const target = new THREE.Mesh(sample, mesh.material);
        target.frustumCulled = false;
        return target;
      }),
    draw(origin: { x: number; z: number }, time: number) {
      // 世界を置くまでは原点に重なっているので描かない
      object.visible = wildlife.placed;
      birdTime.value = shared.time.value = time;
      let at = 0;
      const player = wildlife.last;
      for (const flock of wildlife.flocks) {
        for (const bird of flock.birds) {
          // プレイヤーから遠くの鳥は点より小さくする。sim はこの先で群れを置き直す
          shows.setX(at, 1 - smoothstep((Math.hypot(bird.x - player.x, bird.y - player.y, bird.z - player.z) - FADE_FROM) / (FADE_TO - FADE_FROM)));
          places.setXYZW(at++, bird.x - origin.x, bird.y, bird.z - origin.z, flock.yaw);
        }
      }
      places.needsUpdate = shows.needsUpdate = true;
      riverWake(wildlife).forEach((p, i) => shared.wake.value[i].set(p.x - origin.x, p.y, p.z - origin.z, p.strength));
      shared.room.value = wildlife.length * 0.3 + 2;
      rivers.forEach((view, i) => {
        const river = wildlife.rivers[i];
        const { path, flow } = view.uniforms;
        river.path.forEach((p, j) => path.value[j].set(p.x - origin.x, p.y, p.z - origin.z));
        flow.value.set(river.head - river.from, river.length, river.speed, ((river.from % 2000) + 2000) % 2000);
        view.mesh.visible = river.path.some((p) => Math.hypot(p.x - player.x, p.y - player.y, p.z - player.z) < 500);
        // 泳いでいる途中で数を変えると魚が現れたり消えたりするので、見えない所に置き直したときに合わせる
        if (view.born !== river.born) {
          view.born = river.born;
          (view.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = Math.round(FISH * quality().detail);
        }
      });
      shared.whales.value.forEach((place, i) => {
        const whale = wildlife.near[i];
        if (!whale) return void place.set(0, 0, 0, 0);
        place.set(whale.x - origin.x, whale.y, whale.z - origin.z, whale.length);
        shared.axes.value[i].set(Math.cos(whale.yaw ?? 0), Math.sin(whale.yaw ?? 0));
      });
    },
  };
}
