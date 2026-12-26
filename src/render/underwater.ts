import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { cellHash, KINDS, stepSeabed, type Seabed, type SeabedKind } from '../sim/seabed';
import { lensPhase, PATTERN_PERIOD, SWELLS, waveHeight } from '../sim/terrainWaves';
import { cullPlaced, createViewCheck } from '../sim/viewCull';
import type { World } from '../sim/world';
import { createCullViewReader } from './cullView';
import { COMMON } from './glsl';
import { shader, type Lighting } from './material';
import { LATTICE_NOISE, noiseLattice } from './noiseLattice';
import { RIFT_CLIP_PARS } from './riftClip';
import { styleDefines, type StyleId } from './style';

/** カメラがこの高さより下にある間だけ、海の中の物を描く。海面は不透明なので、上からは見えない */
const VISIBLE_HEIGHT = 2.5;
/** カメラがこの高さより下に来たら、潜る前から海底を用意し始める */
const PREPARE_HEIGHT = 25;
const SNOW = 700;
const SHAFTS = 44;
/** 泡の列を繰り返す箱の一辺 (m) */
export const BUBBLE_BOX = 32;
const BUBBLE_COLUMNS = 18;
const BUBBLES_PER_COLUMN = 24;
const SCHOOLS = 10;
const FISH = 48;
/** 魚の群れを置く升目 */
const SCHOOL_CELL = 70;
const MAX_ITEMS = 1600;

const PARS = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
${COMMON}
`;
const FRAGMENT_PARS = /* glsl */ `
#include <logdepthbuf_pars_fragment>
${COMMON}
${RIFT_CLIP_PARS}
in vec3 vWorld;
out vec4 outColor;
`;

/** 海の中に立つ物と魚の塗り。光は上から来る */
const SOLID_FRAGMENT = /* glsl */ `
${FRAGMENT_PARS}
${LATTICE_NOISE}
in vec3 vColor, vNormal;
/** 物ごとの座標。世界の座標で模様を付けると、原点の移動で跳び、泳ぐ魚の上を流れる */
in vec3 vPaint;
#if STYLE == 3 && defined(KIND)
#if KIND == 3
in vec2 vLeaf;
#endif
#endif

void main() {
  #include <logdepthbuf_fragment>
  if (riftKept(vWorld) < 0.) discard;
#if STYLE == 1
  vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
#else
  vec3 n = normalize(vNormal);
  if (!gl_FrontFacing) n = -n;
#endif
  float l = max(dot(n, normalize(sunDir + vec3(0., 1., 0.))), 0.);
#if STYLE == 0
  l = mix(smoothstep(.25, .45, l) * .7 + smoothstep(.7, .85, l) * .3, l, .3);
#elif STYLE == 2
  l = smoothstep(.3, .38, l + (latticeNoise(vPaint * .45) - .5) * .5);
#endif
  float lit = 1. - cloudShadow(vWorld);
  vec3 albedo = vColor;
#if STYLE == 3 && defined(KIND)
#if KIND == 0
  // 藻や付着物のまだら
  albedo *= .45 + 1.1 * (latticeNoise(vPaint * 1.7) * .65 + latticeNoise(vPaint * 6.) * .35);
#elif KIND == 3
  albedo *= mix(vec3(.55, .42, .4), vec3(1.5, 1.35, .75), smoothstep(.05, 1., vLeaf.y));
  float vein = latticeNoise(vec3(vLeaf.x * 7., vLeaf.y * 3., vPaint.x * 2.));
  albedo *= .65 + .7 * vein + .45 * (1. - smoothstep(0., .25, abs(vLeaf.x)));
#endif
#endif
  vec3 color = albedo * (sunColor * l * lit * .8 + ambientColor * (.6 + .4 * n.y) + .02);
  color *= 1. + caustic(vWorld) * lit * 2. * clamp(n.y, 0., 1.);
  // 葉や扇は光が透けるので、影の側も真っ暗にしない
  color += albedo * waterBright * waterLight() * .35 * (1. - l);
#if STYLE == 2
  color *= mix(vec3(.6, .85, 1.35), vec3(1.4, 1., .75), smoothstep(.3, .7, latticeNoise(vPaint * .22)));
#endif
  outColor = vec4(applyFog(color, vWorld), 1);
}`;

const decorVertex = /* glsl */ `
${PARS}
/** xyz: 根元、w: 大きさ */
in vec4 iPlace;
/** x: 向き、y: 色の違い */
in vec2 iForm;
uniform vec3 colorA, colorB;
out vec3 vWorld, vColor, vNormal, vPaint;
#if STYLE == 3 && KIND == 3
in vec2 leaf;
out vec2 vLeaf;
#endif

void main() {
  float c = cos(iForm.x), s = sin(iForm.x);
  mat3 turn = mat3(c, 0., s, 0., 1., 0., -s, 0., c);
#if STYLE == 3 && KIND == 3
  vLeaf = leaf;
#endif
  vec3 local = turn * position * iPlace.w;
  vPaint = local + vec3(iForm, iForm.x) * 37.;
#if KIND == 3
  // 海藻は、上ほど大きく波に揺れる
  float h = position.y;
  float phase = waterTime * 1.1 + iForm.x * 3. - h * 3.2;
  local.x += sin(phase) * h * iPlace.w * .14;
  local.z += cos(phase * .7) * h * iPlace.w * .09;
#endif
  vWorld = iPlace.xyz + local;
  vNormal = turn * normal;
  vColor = mix(colorA, colorB, iForm.y) * (.55 + .45 * clamp(position.y * 1.4 + .3, 0., 1.));
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.);
  #include <logdepthbuf_vertex>
}`;

const fishVertex = /* glsl */ `
${PARS}
/** xyz: 群れの中心、w: 群れの番号 */
in vec4 iSchool;
in float iFish;
out vec3 vWorld, vColor, vNormal, vPaint;

void main() {
  int school = int(iSchool.w), fish = int(iFish);
  float h1 = hash2(ivec2(fish, school)), h2 = hash2(ivec2(fish + 77, school)), h3 = hash2(ivec2(fish + 191, school));
  float way = hash2(ivec2(school, 5)) < .5 ? -1. : 1.;
  float ring = 3. + 7. * hash2(ivec2(school, 9)) + h1 * 3.5;
  float a = way * (waterTime * (2.2 + h2 * .25) / ring + h3 * 2.4) + iSchool.w;
  vec3 center = iSchool.xyz + vec3(cos(a) * ring, (h2 - .5) * 4. + sin(waterTime * .7 + h3 * 6.) * .6, sin(a) * ring * .75);
  vec3 forward = normalize(vec3(-sin(a) * way, 0., cos(a) * .75 * way));
  vec3 side = vec3(-forward.z, 0., forward.x);
  float size = .55 + .35 * hash2(ivec2(school, 13)) + .2 * h1;
  vec3 local = position * size;
  vPaint = local + vec3(h1, h2, h3) * 37.;
  float wag = sin(waterTime * 11. + h3 * 20. + position.x * 5.) * max(-position.x, 0.) * .35 * size;
  vWorld = center + forward * local.x + vec3(0., local.y, 0.) + side * (local.z + wag);
  vNormal = forward * normal.x + vec3(0., normal.y, 0.) + side * normal.z;
  float kind = hash2(ivec2(school, 21));
  vec3 body = kind < .34 ? vec3(.95, .72, .12) : kind < .67 ? vec3(.5, .72, .85) : vec3(.95, .38, .16);
#if STYLE == 3
  body = mix(vec3(.35, .45, .5), body * body, .25);
#else
  body = pow(body, vec3(2.2));
#endif
  // 背は濃く、腹は明るい
  vColor = mix(body * .45, body * 1.3 + .05, 1. - smoothstep(-.2, .15, position.y));
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.);
  #include <logdepthbuf_vertex>
}`;

const snowVertex = /* glsl */ `
${PARS}
uniform vec2 patternOffset;
in vec2 corner;
in vec3 seed;
out vec3 vWorld;
out vec2 vUv;
out float vAlpha;

void main() {
  const float box = 36.;
  vec3 anchor = vec3(patternOffset.x, 0., patternOffset.y);
  vec3 drift = vec3(1.2 * sin(waterTime * .13 + seed.y * 30.), -.12 * waterTime + .25 * sin(waterTime * .2 + seed.x * 20.), 1.2 * cos(waterTime * .11 + seed.z * 30.));
  vec3 p = seed * box + drift - anchor;
  vec3 center = cameraPosition + mod(p - cameraPosition, box) - box * .5;
  vWorld = center;
  float dist = length(center - cameraPosition);
  float radius = .012 + .03 * fract(seed.x * 17.3);
  vAlpha = (1. - smoothstep(12., 18., dist)) * smoothstep(1., 3., dist) * step(center.y, waterLevel - .4) * step(center.y, -.3);
  vUv = corner;
  vec4 view = viewMatrix * vec4(center, 1.);
  view.xy += corner * radius;
  gl_Position = vAlpha > 0. ? projectionMatrix * view : vec4(2., 2., 2., 1.);
  #include <logdepthbuf_vertex>
}`;

const snowFragment = /* glsl */ `
${FRAGMENT_PARS}
in vec2 vUv;
in float vAlpha;

void main() {
  #include <logdepthbuf_fragment>
  float d = length(vUv);
#if STYLE == 1
  d = (abs(vUv.x) + abs(vUv.y));
#endif
  float alpha = (1. - smoothstep(.3, 1., d)) * vAlpha * .65;
#if STYLE == 3
  // 太陽の方を向くと粒が光を通して明るく、背にすると沈む
  float toward = max(dot(normalize(vWorld - cameraPosition), sunDir), 0.);
  // 1 を超えると半精度の描き先では後ろの色を引いてしまい、黒い点になる
  alpha = min(alpha * (.55 + 1.6 * toward * toward * toward), 1.);
#endif
  if (alpha < .01 || riftKept(vWorld) < 0.) discard;
  outColor = vec4(applyFog((sunColor * .5 + ambientColor) * vec3(.75, .95, 1.), vWorld), alpha);
}`;

/** 写実の海の中で、ところどころから列になって昇る小さな泡 */
const bubbleVertex = /* glsl */ `
${PARS}
uniform vec2 patternOffset;
in vec2 corner;
/** x, w: 揺れ, y: 昇り始めの高さ, z: 大きさ */
in vec4 seed;
out vec3 vWorld;
out vec2 vUv;
out float vAlpha;

void main() {
  const float box = ${BUBBLE_BOX}.;
  int column = gl_VertexID / 4 / ${BUBBLES_PER_COLUMN};
  vec2 foot = vec2(hash2(ivec2(column, 3)), hash2(ivec2(column, 4))) * box - patternOffset;
  float rise = seed.y * box + (1.1 + seed.z) * waterTime;
  vec2 xz = cameraPosition.xz + mod(foot - cameraPosition.xz, box) - box * .5;
  xz += vec2(sin(rise * 1.7 + seed.w * 30.), cos(rise * 1.3 + seed.x * 20.)) * (.15 + .25 * seed.w);
  vec3 center = vec3(xz.x, cameraPosition.y + mod(rise - cameraPosition.y, box * .5) - box * .25, xz.y);
  vWorld = center;
  float dist = length(center - cameraPosition);
  float radius = .018 + .07 * seed.z * seed.z * seed.z;
  vAlpha = (1. - smoothstep(10., 15., dist)) * smoothstep(1.2, 3., dist) * smoothstep(.3, 1.5, waterLevel - center.y) * step(center.y, -.3);
  // 縦は box の半分で繰り返すので、折り返す手前で薄くする
  vAlpha *= 1. - smoothstep(box * .1875, box * .25, abs(center.y - cameraPosition.y));
  vUv = corner;
  vec4 view = viewMatrix * vec4(center, 1.);
  view.xy += corner * radius;
  gl_Position = vAlpha > 0. ? projectionMatrix * view : vec4(2., 2., 2., 1.);
  #include <logdepthbuf_vertex>
}`;

/** 泡は縁で全反射して光り、中は後ろの水が透ける */
const bubbleFragment = /* glsl */ `
${FRAGMENT_PARS}
in vec2 vUv;
in float vAlpha;

void main() {
  #include <logdepthbuf_fragment>
  float d = length(vUv);
  if (d > 1. || riftKept(vWorld) < 0.) discard;
  float rim = smoothstep(.45, .85, d) * (1. - smoothstep(.85, 1., d));
  float glint = 1. - smoothstep(.1, .3, length(vUv - vec2(-.25, .4)));
  float alpha = (rim * (.35 + .35 * max(vUv.y, 0.)) + glint * .8 + .06) * vAlpha;
  outColor = vec4(applyFog(waterBright * waterLight() * 1.6 + (sunColor * .5 + ambientColor) * .35, vWorld), alpha);
}`;

const shaftVertex = /* glsl */ `
${PARS}
uniform vec2 patternOffset;
in vec2 corner;
in vec4 seed;
out vec3 vWorld;
out vec2 vUv;
out float vStrength, vPhase;
/** 写実では台形の幅。vUv.x に掛けて渡し、画素で割ると、三角形の継ぎ目で折れない */
out float vSpread;
#if STYLE == 3
out float vFocus;
#endif

void main() {
  const float box = 110.;
  vec2 p = seed.xy * box - patternOffset;
  vec2 top = cameraPosition.xz + mod(p - cameraPosition.xz, box) - box * .5;
  // 屈折で、差し込む光は太陽より真下に向く
  vec3 axis = -normalize(vec3(sunDir.x * .6, max(sunDir.y, .5), sunDir.z * .6));
  float along = corner.y * .5 + .5;
  float width = 1. + 3.5 * seed.z * seed.z;
  vec3 spine = vec3(top.x, -.4, top.y) + axis * along * (26. + 34. * seed.w);
#if STYLE == 3
  // 上下で向きを変えると四角形がねじれて、細い筋が折れて見える
  vec3 middle = vec3(top.x, -.4, top.y) + axis * (13. + 17. * seed.w);
  vec3 side = normalize(cross(axis, middle - cameraPosition));
  // 真上の水面に入る所のうねりで、筋の全体が一緒に明るくなる
  vFocus = surfaceLens(top).z;
#else
  vec3 side = normalize(cross(axis, spine - cameraPosition));
#endif
  float widening = .6 + along;
  vWorld = spine + side * corner.x * width * widening;
  // 折れが見えるのは、写実の細い筋 (fibre) だけ
  vSpread = STYLE == 3 ? widening : 1.;
  vUv = vec2(corner.x * vSpread, along);
  float fade = 1. - smoothstep(.3, .5, length(top - cameraPosition.xz) / box);
  vStrength = fade * smoothstep(3., 14., length(spine.xz - cameraPosition.xz)) * clamp(sunDir.y * 1.8, .2, 1.)
    * (1. - .8 * cloudCover(vec3(top.x, 0., top.y)));
  vPhase = seed.z * 40. + seed.w * 13.;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.);
  #include <logdepthbuf_vertex>
}`;

const shaftFragment = /* glsl */ `
${FRAGMENT_PARS}
in vec2 vUv;
in float vStrength, vPhase;
in float vSpread;
#if STYLE == 3
in float vFocus;
#endif

void main() {
  #include <logdepthbuf_fragment>
  if (!underwaterPixel(vWorld) || vWorld.y > 0. || riftKept(vWorld) < 0.) discard;
  float sideways = vUv.x / vSpread;
  float x = abs(sideways);
#if STYLE == 1
  float across = 1. - step(.55, x) * .6;
#elif STYLE == 0
  float across = (1. - smoothstep(.55, .95, x)) * .8 + .2 * (1. - x);
#elif STYLE == 3
  float fibre = .55 + .45 * sin(sideways * 13. + vPhase + 2.2 * sin(sideways * 5. - waterTime * .5 + vPhase));
  float across = max(1. - x * x, 0.) * max(1. - x, 0.) * fibre * fibre * 1.7;
#else
  float across = max(1. - x, 0.) * max(1. - x, 0.);
#endif
#if STYLE == 3
  float flicker = .35 + .65 * smoothstep(-.5, .9, vFocus);
#else
  float flicker = .45 + .55 * sin(waterTime * .6 + vPhase + sideways * 2.5) * sin(waterTime * .37 + vPhase * 2.1 - sideways * 4.);
#endif
  float along = smoothstep(0., .06, vUv.y) * pow(max(1. - vUv.y, 0.), 1.4);
#if STYLE == 1
  // 光の帯は、角ばった形の中を一様にして、先へ段で薄くする
  flicker = .45 + .55 * sin(waterTime * .6 + vPhase) * sin(waterTime * .37 + vPhase * 2.1);
  along = step(vUv.y, .35) * .5 + step(vUv.y, .65) * .3;
#endif
  float depth = max(waterLevel - cameraPosition.y, 0.);
  vec3 color = waterBright * waterLight() * across * along * max(flicker, 0.) * vStrength * .34 * exp(-depth * .025);
  outColor = vec4(color, 1);
}`;

/** 半球を崩した岩 */
function rockGeometry() {
  const geometry = new THREE.IcosahedronGeometry(1, 2);
  const p = geometry.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const v = new THREE.Vector3().fromBufferAttribute(p, i);
    const key = Math.round(v.x * 7) * 31 + Math.round(v.y * 7) * 17 + Math.round(v.z * 7);
    v.multiplyScalar(0.72 + 0.55 * cellHash(key, 3, 5));
    p.setXYZ(i, v.x * 1.2, v.y * 0.7, v.z);
  }
  geometry.computeVertexNormals();
  return geometry;
}

/** 写実の岩。ゆるい凹凸だけを付けて、角を立てない */
function smoothRockGeometry() {
  const source = new THREE.IcosahedronGeometry(1, 3);
  source.deleteAttribute('normal');
  source.deleteAttribute('uv');
  const geometry = mergeVertices(source);
  const p = geometry.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const v = new THREE.Vector3().fromBufferAttribute(p, i);
    const bumps = Math.sin(v.x * 2.3 + v.z * 1.7) * Math.sin(v.y * 2.9 - v.x * 1.3) + 0.5 * Math.sin(v.z * 4.1 + v.y * 3.3);
    v.multiplyScalar(1 + 0.2 * bumps);
    p.setXYZ(i, v.x * 1.2, v.y * 0.65, v.z);
  }
  geometry.computeVertexNormals();
  return geometry;
}

/** 枝分かれしたサンゴ */
function coralGeometry() {
  const parts: THREE.BufferGeometry[] = [];
  const branch = (from: THREE.Vector3, direction: THREE.Vector3, length: number, radius: number, level: number, seed: number) => {
    const to = from.clone().addScaledVector(direction, length);
    const tube = new THREE.CylinderGeometry(radius * 0.7, radius, length, 5, 1, level > 0);
    tube.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction));
    tube.translate((from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2);
    parts.push(tube);
    if (level === 0) return;
    for (let i = 0; i < 3; i++) {
      const angle = (i / 3) * Math.PI * 2 + cellHash(seed, i, 2) * 2;
      const lean = 0.5 + 0.5 * cellHash(seed, i, 3);
      const next = direction.clone().add(new THREE.Vector3(Math.cos(angle) * lean, 0.25, Math.sin(angle) * lean)).normalize();
      branch(to, next, length * 0.78, radius * 0.68, level - 1, seed * 3 + i + 1);
    }
  };
  branch(new THREE.Vector3(0, -0.1, 0), new THREE.Vector3(0, 1, 0), 0.55, 0.2, 2, 1);
  return mergeGeometries(parts)!;
}

/** 扇の形に広がるサンゴ */
function fanGeometry() {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = -5; i <= 5; i++) {
    const angle = i * 0.22;
    const length = 1.1 + 0.35 * cellHash(i, 1, 4);
    const rib = new THREE.PlaneGeometry(0.16, length, 1, 1);
    rib.translate(0, length / 2, 0);
    rib.rotateZ(angle);
    rib.translate(0, 0, (cellHash(i, 2, 4) - 0.5) * 0.1);
    parts.push(rib);
  }
  return mergeGeometries(parts)!;
}

/** 高さ 1 の細長い葉を 3 枚 */
function weedGeometry() {
  const parts = [0, 1, 2].map((i) => {
    const leaf = new THREE.PlaneGeometry(0.07, 1 - i * 0.18, 1, 10);
    const p = leaf.getAttribute('position') as THREE.BufferAttribute;
    const height = 1 - i * 0.18;
    for (let n = 0; n < p.count; n++) {
      const up = p.getY(n) / height + 0.5;
      p.setX(n, p.getX(n) * (0.4 + Math.sin(up * Math.PI) + 0.5 * Math.abs(Math.sin(up * 17))));
    }
    leaf.translate(0, height / 2, 0);
    leaf.rotateY(i * 2.1);
    leaf.translate(Math.cos(i * 2.1) * 0.06, 0, Math.sin(i * 2.1) * 0.06);
    leaf.computeVertexNormals();
    return leaf;
  });
  return mergeGeometries(parts)!;
}

/** 写実の海藻。縁が波打ち、先へ向かって反る。leaf は x: 葉の幅方向 (-1〜1), y: 根元からの割合 */
function frondGeometry() {
  const parts = [0, 1, 2].map((i) => {
    const height = 1 - i * 0.18;
    const blade = new THREE.PlaneGeometry(2, height, 2, 14);
    const p = blade.getAttribute('position') as THREE.BufferAttribute;
    const leaf = new Float32Array(p.count * 2);
    for (let n = 0; n < p.count; n++) {
      const across = Math.round(p.getX(n));
      const up = p.getY(n) / height + 0.5;
      leaf.set([across, up], n * 2);
      const ruffle = Math.sin(up * 29 + i * 2 + across);
      const width = 0.018 + 0.05 * Math.sin(Math.PI * Math.min(up * 0.92 + 0.04, 1)) * (1 + 0.28 * ruffle);
      const bend = up * up * (0.22 - 0.05 * i);
      p.setX(n, across * width + 0.045 * Math.sin(up * 4 + i * 2.6) * up);
      p.setZ(n, bend + (across === 0 ? 0.018 : 0.022 * ruffle));
    }
    blade.setAttribute('leaf', new THREE.BufferAttribute(leaf, 2));
    blade.translate(0, height / 2, 0);
    blade.rotateY(i * 2.1);
    blade.translate(Math.cos(i * 2.1) * 0.06, 0, Math.sin(i * 2.1) * 0.06);
    blade.computeVertexNormals();
    return blade;
  });
  return mergeGeometries(parts)!;
}

/** +x を向いた魚。長さ約 1 */
function fishGeometry() {
  const body = new THREE.OctahedronGeometry(0.5, 1);
  body.scale(0.95, 0.42, 0.2);
  const tail = new THREE.BufferGeometry();
  tail.setAttribute('position', new THREE.Float32BufferAttribute([-0.4, 0, 0, -0.72, 0.22, 0, -0.62, 0, 0, -0.4, 0, 0, -0.62, 0, 0, -0.72, -0.22, 0], 3));
  tail.computeVertexNormals();
  tail.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(12), 2));
  return mergeGeometries([body.index ? body.toNonIndexed() : body, tail])!;
}

/** 写実以外は鮮やかにする */
const COLORS: Record<SeabedKind, { flat: [number, number]; real: [number, number] }> = {
  rock: { flat: [0x8d93a8, 0xa8928a], real: [0x6a6a60, 0x80725e] },
  coral: { flat: [0xff7f8e, 0xffb35c], real: [0xd8705c, 0xd8a866] },
  fan: { flat: [0xc27bd8, 0xff6f61], real: [0x9a5882, 0xc05a4a] },
  weed: { flat: [0x4cc47c, 0xb4d850], real: [0x5a8a42, 0xa89438] },
};

function quads(count: number, name: string, size: number, value: (i: number, c: number) => number) {
  const corners = new Float32Array(count * 8);
  const seeds = new Float32Array(count * 4 * size);
  const indices: number[] = [];
  for (let i = 0; i < count; i++) {
    corners.set([-1, -1, 1, -1, 1, 1, -1, 1], i * 8);
    for (let c = 0; c < size; c++) {
      const v = value(i, c);
      for (let n = 0; n < 4; n++) seeds[(i * 4 + n) * size + c] = v;
    }
    indices.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 12), 3));
  geometry.setAttribute('corner', new THREE.BufferAttribute(corners, 2));
  geometry.setAttribute(name, new THREE.BufferAttribute(seeds, size));
  geometry.setIndex(indices);
  return geometry;
}

/** 海の中の物。カメラが水面の近くか水中にある間だけ描く */
export function createUnderwater(
  lighting: Lighting,
  style: StyleId,
  seabed: Seabed,
  /** 海底の物のうち、描く割合 */
  density: () => number = () => 1,
  /** 計算の少ない版で描くか */
  light: () => boolean = () => false,
) {
  const object = new THREE.Group();
  object.visible = false;
  const patternOffset = { value: new THREE.Vector2() };
  const defines = styleDefines(style);
  const add = (geometry: THREE.BufferGeometry, material: THREE.ShaderMaterial) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    object.add(mesh);
    return mesh;
  };
  const colorOf = (hex: number) => ({ value: new THREE.Color(hex) });
  const solidLighting = { ...lighting, noiseLattice: { value: noiseLattice() } };

  const decor = KINDS.map((kind, index) => {
    const rock = style === 'realistic' ? smoothRockGeometry : rockGeometry;
    const weed = style === 'realistic' ? frondGeometry : weedGeometry;
    const source = { rock, coral: coralGeometry, fan: fanGeometry, weed }[kind]();
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = source.index;
    geometry.setAttribute('position', source.getAttribute('position'));
    geometry.setAttribute('normal', source.getAttribute('normal'));
    if (source.hasAttribute('leaf')) geometry.setAttribute('leaf', source.getAttribute('leaf'));
    const place = new THREE.InstancedBufferAttribute(new Float32Array(MAX_ITEMS * 4), 4).setUsage(THREE.DynamicDrawUsage);
    const form = new THREE.InstancedBufferAttribute(new Float32Array(MAX_ITEMS * 2), 2).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('iPlace', place);
    geometry.setAttribute('iForm', form);
    geometry.instanceCount = 0;
    const [a, b] = COLORS[kind][style === 'realistic' ? 'real' : 'flat'];
    add(
      geometry,
      shader({
        defines: { ...defines, KIND: index },
        uniforms: { ...solidLighting, colorA: colorOf(a), colorB: colorOf(b) },
        vertexShader: decorVertex,
        fragmentShader: SOLID_FRAGMENT,
        side: THREE.DoubleSide,
      }),
    );
    source.computeBoundingSphere();
    // 根元から一番遠い頂点まで。海藻は揺れる分を足す
    const reach = source.boundingSphere!.center.length() + source.boundingSphere!.radius + (kind === 'weed' ? 0.17 : 0);
    /** 周りのすべて。このうち視界にかかるものだけを描く */
    const all = { place: new Float32Array(MAX_ITEMS * 4), form: new Float32Array(MAX_ITEMS * 2), count: 0 };
    return { kind, geometry, place, form, reach, all, stale: createViewCheck() };
  });

  const fish = fishGeometry();
  const school = new THREE.InstancedBufferGeometry();
  school.setAttribute('position', fish.getAttribute('position'));
  school.setAttribute('normal', fish.getAttribute('normal'));
  const schools = new THREE.InstancedBufferAttribute(new Float32Array(SCHOOLS * FISH * 4), 4).setUsage(THREE.DynamicDrawUsage);
  school.setAttribute('iSchool', schools);
  school.setAttribute(
    'iFish',
    new THREE.InstancedBufferAttribute(new Float32Array(SCHOOLS * FISH).map((_, i) => i % FISH), 1),
  );
  school.instanceCount = 0;
  add(school, shader({ defines, uniforms: { ...solidLighting }, vertexShader: fishVertex, fragmentShader: SOLID_FRAGMENT, side: THREE.DoubleSide }));

  const random = (salt: number) => (i: number, c: number) => cellHash(i, c, salt);
  const bubbles =
    style === 'realistic'
      ? add(
          quads(BUBBLE_COLUMNS * BUBBLES_PER_COLUMN, 'seed', 4, random(41)),
          shader({
            defines,
            uniforms: { ...lighting, patternOffset },
            vertexShader: bubbleVertex,
            fragmentShader: bubbleFragment,
            transparent: true,
            depthWrite: false,
          }),
        )
      : null;
  add(
    quads(SNOW, 'seed', 3, random(11)),
    shader({
      defines,
      uniforms: { ...lighting, patternOffset },
      vertexShader: snowVertex,
      fragmentShader: snowFragment,
      transparent: true,
      depthWrite: false,
    }),
  );
  add(
    quads(SHAFTS, 'seed', 4, random(23)),
    shader({
      defines,
      uniforms: { ...lighting, patternOffset },
      vertexShader: shaftVertex,
      fragmentShader: shaftFragment,
      transparent: true,
      depthWrite: false,
      // 色だけを足す。alpha は裂け目の合成が覆っている割合として読むので、変えない
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor,
      side: THREE.DoubleSide,
    }),
  );

  let drawn = { version: -1, x: 0, z: 0, density: 1 };
  /** all を書き直した回数 */
  let filled = 0;
  const readView = createCullViewReader();
  let schoolsAt = '';

  const fillDecor = (origin: { x: number; z: number }) => {
    for (const { all } of decor) all.count = 0;
    for (const items of seabed.cells.values()) {
      for (const item of items) {
        const { all } = decor[KINDS.indexOf(item.kind)]!;
        const n = all.count;
        // tint は 0〜1 に一様に散るので、間引く物の選び分けにも使う。そのまま比べると色が片側に偏る
        if (n >= MAX_ITEMS || (item.tint * 7.31) % 1 > drawn.density) continue;
        all.count++;
        all.place[n * 4] = item.x - origin.x;
        all.place[n * 4 + 1] = item.y - 0.15;
        all.place[n * 4 + 2] = item.z - origin.z;
        all.place[n * 4 + 3] = item.size;
        all.form[n * 2] = item.yaw;
        all.form[n * 2 + 1] = item.tint;
      }
    }
    filled++;
  };

  const cull = (camera: THREE.PerspectiveCamera) => {
    const view = readView(camera, object);
    for (const { geometry, place, form, reach, all, stale } of decor) {
      if (!stale(filled, view)) continue;
      const out = { place: place.array as Float32Array, form: form.array as Float32Array };
      geometry.instanceCount = cullPlaced(all, out, view, reach);
      // 長さ 0 の範囲は、WebGL2 では配列の終わりまでを意味する
      if (geometry.instanceCount === 0) continue;
      for (const attribute of [place, form]) {
        // 使っている分だけを送る
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0, geometry.instanceCount * attribute.itemSize);
        attribute.needsUpdate = true;
      }
    }
  };

  const fillSchools = (x: number, z: number, origin: { x: number; z: number }) => {
    const ci = Math.floor(x / SCHOOL_CELL);
    const cj = Math.floor(z / SCHOOL_CELL);
    const key = `${ci},${cj},${origin.x},${origin.z}`;
    if (key === schoolsAt) return;
    schoolsAt = key;
    let count = 0;
    for (const [di, dj] of [[0, 0], [1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1], [2, 0], [0, 2], [-2, 0], [0, -2]]) {
      const i = ci + di;
      const j = cj + dj;
      const sx = (i + cellHash(i, j, 31)) * SCHOOL_CELL;
      const sz = (j + cellHash(i, j, 32)) * SCHOOL_CELL;
      const ground = seabed.height(sx, sz);
      if (ground > -10 || count >= SCHOOLS) continue;
      // 海底の近くを泳ぐ群れと、中ほどの群れがある
      const y = Math.min(-5, Math.max(ground + 5, -4 - 24 * cellHash(i, j, 33)));
      const number = ((i % 97) + 97) % 97 * 101 + (((j % 97) + 97) % 97);
      for (let f = 0; f < FISH; f++) schools.setXYZW(count * FISH + f, sx - origin.x, y, sz - origin.z, number % 1000);
      count++;
    }
    school.instanceCount = count * FISH;
    schools.needsUpdate = true;
  };

  return {
    object,
    /** 描く直前に、向きを決めた後の camera で呼ぶ */
    prepare(camera: THREE.PerspectiveCamera) {
      if (object.visible) cull(camera);
    },
    warmUpTargets() {
      return object.children.map((child) => {
        const mesh = child as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
        const geometry = mesh.geometry.clone();
        if (geometry instanceof THREE.InstancedBufferGeometry) geometry.instanceCount = 1;
        const target = new THREE.Mesh(geometry, mesh.material);
        target.frustumCulled = false;
        return target;
      });
    },
    update(world: World, camera: THREE.Camera) {
      const { origin } = world;
      const x = camera.position.x + origin.x;
      const z = camera.position.z + origin.z;
      lighting.waterTime.value = world.time;
      lighting.swellLens.value.set(lensPhase(SWELLS[0], world.time, origin), lensPhase(SWELLS[2], world.time, origin));
      lighting.waterLevel.value = waveHeight(x, z, world.time);
      patternOffset.value.set(((origin.x % PATTERN_PERIOD) + PATTERN_PERIOD) % PATTERN_PERIOD, ((origin.z % PATTERN_PERIOD) + PATTERN_PERIOD) % PATTERN_PERIOD);
      object.visible = camera.position.y < VISIBLE_HEIGHT;
      if (bubbles) bubbles.visible = !light();
      if (camera.position.y > PREPARE_HEIGHT) return;
      stepSeabed(seabed, x, z);
      const kept = density();
      if (seabed.version !== drawn.version || origin.x !== drawn.x || origin.z !== drawn.z || kept !== drawn.density) {
        drawn = { version: seabed.version, x: origin.x, z: origin.z, density: kept };
        fillDecor(origin);
      }
      fillSchools(x, z, origin);
    },
  };
}
