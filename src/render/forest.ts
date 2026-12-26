import * as THREE from 'three';
import { CANOPY_SIZE, CANOPY_TEXEL } from '../sim/canopy';
import { GRASS_STRIDE, TREE_CELL, TREE_KINDS, TREE_STRIDE } from '../sim/forest';
import type { World } from '../sim/world';
import type { CurrentQuality } from '../settings/quality';
import { farShape, grassShape, treeShape } from './forestShapes';
import { forestSource, GRASS_RADIUS } from './forestSource';
import { COMMON } from './glsl';
import { shader, type Lighting } from './material';
import { styleDefines, type StyleId } from './style';
import type { TerrainSource } from './terrainSource';

/** この距離の間で、近くの形から遠くの形へ画素を入れ替える */
const NEAR_START = 320;
const NEAR_END = 400;
/** 遠くは木を減らして、地面の森の色に溶かす */
const THIN = [500, 1300, 1450, 1750] as const;
/** これだけカメラが動いたら、並べ直す。並べる範囲はこの分だけ広く取る */
const REFILL = 40;
/** 升目が届き続ける間に並べ直す間隔 (秒) */
const ARRIVAL_WAIT = 0.25;
const CANOPY_STEP = 128;
/** 影の地図の一辺の半分 */
const CANOPY_REACH = (CANOPY_SIZE * CANOPY_TEXEL) / 2;
const NEAR_CAPACITY = 2600;
const FAR_CAPACITY = 20_000;
const GRASS_CAPACITY = 18_000;
/** 木や草が避けるクジラの数。もう 1 つはカメラ */
const BODIES = 8;

const PARS = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
${COMMON}
/** xyz: 根元 (原点からの相対座標)、w: 高さ */
in vec4 iPlace;
/** x: 色の違い、y: 間引く順 */
in vec2 iForm;
/** xyz: クジラかカメラの位置、w: 避ける半径 (0 はなし) */
uniform vec4 bodies[${BODIES + 1}];
uniform float forestTime, density;
in vec3 puff;
out vec3 vWorld, vColor, vNormal, vBase, vPuff, vObject;
out float vUp, vSwap, vLeaf;
/** 塊ごとの乱数の種。カメラと一緒に模様が滑らないように、塊の位置から決める */
out float vSeed;

/** 近くを通る体に触れないように、高さの倍率と、倒れる向きを返す */
vec3 dodge(vec3 base, float height) {
  float scale = 1.;
  vec2 lean = vec2(0.);
  for (int i = 0; i < ${BODIES + 1}; i++) {
    float radius = bodies[i].w;
    if (radius <= 0.) continue;
    vec2 away = base.xz - bodies[i].xz;
    float apart = length(away);
    float near = 1. - smoothstep(radius, radius * 1.6 + 6., apart);
    float room = max(bodies[i].y - radius * .4 - base.y, height * .2);
    if (near <= 0. || room >= height) continue;
    scale = min(scale, mix(1., room / height, near));
    lean += away / max(apart, .1) * near * (height - room) * .5;
  }
  return vec3(lean.x, scale, lean.y);
}

mat2 turn(float angle) { return mat2(cos(angle), sin(angle), -sin(angle), cos(angle)); }
`;

const treeVertex = /* glsl */ `
${PARS}
uniform vec3 colors[4];
uniform vec3 groundColor;
#ifndef FAR
in float crown;
#endif
void main() {
  vec3 base = iPlace.xyz;
  float dist = distance(base, cameraPosition);
  float keep = (1. - .75 * smoothstep(${THIN[0]}., ${THIN[1]}., dist)) * (1. - smoothstep(${THIN[2]}., ${THIN[3]}., dist)) * density;
  // 間引く木は、縮んで消える
  float grown = clamp((keep * 1.1 - fract(iForm.y)) * 8., 0., 1.);
  float swap = smoothstep(${NEAR_START}., ${NEAR_END}., dist);
#ifdef FAR
  float shown = step(${NEAR_START}., dist) * grown;
#else
  float shown = step(dist, ${NEAR_END}.) * grown;
#endif
  float height = iPlace.w * (.3 + .7 * grown);
  vec3 bent = dodge(base, height);
  // 減らした分は、残る木を太らせて覆う
  float wide = 1. + smoothstep(${THIN[0]}., ${THIN[1]}., dist);
  vec3 local = position;
  float leaf = 1.;
  vec3 n = vec3(0., 1., 0.);
#ifdef FAR
#if STYLE == 1
  // 八面体に似た形を、針葉樹は下の太いとがった形、ほかは丸い形にする
  float conifer = float(KIND_OF_INSTANCE == 0);
  float radius = conifer > .5 ? .22 : KIND_OF_INSTANCE == 2 ? .6 : .34;
  // 胴は地面の近くから立ち上げて、浮いたひし形に見えないようにする
  float foot = conifer > .5 ? .7 : .55;
  float waist = conifer > .5 ? .22 : .68;
  local.xz *= radius * (local.y < .25 ? foot : 1.);
  local.y = local.y > .75 ? .97 : local.y < .25 ? -.1 : waist;
#endif
#else
  leaf = crown;
  n = normal;
#endif
  mat2 spin = turn(iForm.x * 40.);
  local.xz = spin * local.xz;
  n.xz = spin * n.xz;
  vUp = local.y;
  vObject = position;
  vSeed = fract(dot(position, vec3(17.3, 5.1, 11.7)) + iForm.x * 7.) * 40.;
  local *= vec3(height * wide, height * bent.y, height * wide);
  float gust = sin(forestTime * 1.3 + base.x * .07 + base.z * .05) + .5 * sin(forestTime * 2.9 + base.x * .21);
  local.xz += (vec2(.012, .008) * gust * height + bent.xz) * max(vUp, 0.) * max(vUp, 0.);
  vWorld = base + local * step(.001, shown);
  vPuff = puff;
  if (puff.z > 0.) {
    // 円板の頂点を、カメラの右と上へ広げる
    vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vWorld += (right * puff.x + up * puff.y) * puff.z * height * wide * mix(bent.y, 1., .4) * step(.001, shown);
    vUp += puff.y * puff.z;
  }
  vBase = base + vec3(0., height * .5, 0.);
  vNormal = n;
  vSwap = swap;
  vLeaf = leaf;
  vec3 color = colors[KIND_OF_INSTANCE] * (.8 + .45 * fract(iForm.x * 13.7));
  // 同じ種類でも、黄色みの違いを付ける
  color *= mix(vec3(1.), vec3(1.25, 1.08, .7), smoothstep(.6, 1., fract(iForm.x * 5.3)));
#ifdef FAR
  vSeed = float(KIND_OF_INSTANCE);
#endif
  // 遠いほど地面の森の色へ寄せて、黒い点々に見えないようにする
  color = mix(color, groundColor, smoothstep(150., 900., dist) * .8);
  vColor = mix(colors[0] * .45 + vec3(.02, .008, 0.), color, leaf);
  gl_Position = shown > 0. ? projectionMatrix * viewMatrix * vec4(vWorld, 1.) : vec4(2., 2., 2., 1.);
  #include <logdepthbuf_vertex>
}`;

const grassVertex = /* glsl */ `
${PARS}
uniform vec3 colors[4];
/** xy: 地面の法線の x と z, z: 森の濃さ */
in vec3 iGround;
void main() {
  vec3 base = iPlace.xyz;
  float dist = distance(base, cameraPosition);
  float grown = 1. - smoothstep(${GRASS_RADIUS * 0.6}., ${GRASS_RADIUS - 8}., distance(base.xz, cameraPosition.xz) + (iForm.x - .5) * 24.);
  grown *= step(iForm.x, density);
  float height = iPlace.w * grown;
  vec3 bent = dodge(base, height);
  vec3 local = position;
  local.xz = turn(iForm.x * 40.) * local.xz;
  vUp = max(local.y, 0.);
  local *= vec3(height, height * bent.y, height);
  // 風は、株ごとにずれて波のように渡る
  float gust = sin(forestTime * 2.1 - base.x * .11 - base.z * .07) * .6 + sin(forestTime * 4.3 + iForm.x * 30.) * .25;
  local.xz += (vec2(.22, .15) * gust * height + bent.xz) * vUp * vUp;
  vWorld = base + local;
  vBase = base;
  vNormal = vec3(iGround.x, sqrt(max(0., 1. - dot(iGround.xy, iGround.xy))), iGround.y);
  vSwap = 0.;
  vLeaf = 0.;
  vPuff = vec3(0.);
  vObject = vec3(0.);
  vSeed = 0.;
  // 株の色は、足元の地面と同じ草地と森の間から取る
  vColor = mix(colors[0], colors[1], smoothstep(.45, .55, iGround.z)) * (.85 + .3 * fract(iForm.x * 7.3)) * mix(vec3(1.), vec3(1.2, 1.05, .7), smoothstep(.6, 1., fract(iForm.x * 3.1)));
  gl_Position = grown > 0. ? projectionMatrix * viewMatrix * vec4(vWorld, 1.) : vec4(2., 2., 2., 1.);
  #include <logdepthbuf_vertex>
}`;

const fragmentShader = /* glsl */ `
#include <logdepthbuf_pars_fragment>
${COMMON}
uniform float seaDarkness;
uniform sampler2D canopyMap;
uniform vec3 canopyFrame;
in vec3 vWorld, vColor, vNormal, vBase, vPuff, vObject;
in float vUp, vSwap, vLeaf, vSeed;
out vec4 outColor;
void main() {
  #include <logdepthbuf_fragment>
#ifndef GRASS
  // 近い形と遠い形は、同じ乱数で画素を分け合うので、穴も重なりもできない
  float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
#ifdef FAR
  if (grain >= vSwap) discard;
#else
  if (grain < vSwap) discard;
#endif
#endif
  float dist = length(vWorld - cameraPosition);
#if STYLE == 1
  vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
#else
  vec3 n = normalize(vNormal);
#endif
#ifdef GRASS
  // 草は、足元の地面と同じ向きとして照らす
  n = normalize(vNormal);
#elif STYLE != 1
  /** 樹冠の縁に近いほど 1 */
  float rim = 0.;
  if (vPuff.z > 0.) {
    vec2 at = vPuff.xy;
    vec3 toEye = normalize(cameraPosition - vWorld);
    vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    float round = length(at);
#ifdef FAR
    // 横からは種類ごとの木の輪郭、上からは丸い樹冠
    float above = smoothstep(.45, .8, toEye.y);
    float side = vSeed < .5
      ? max(abs(at.x) - (1. - at.y) * .34, -.7 - at.y)
      : min(length((at - vec2(0., vSeed > 1.5 && vSeed < 2.5 ? -.5 : .2)) * vec2(1.25, 1.2)) - .8, max(abs(at.x) - .09, at.y));
    float shape = mix(side, length(at) - (vSeed < .5 ? .5 : .75), above);
    if (shape + (noise3(vec3(at * 4., vSeed * 7.)) - .5) * (STYLE == 0 ? 0. : .3) > 0.) discard;
    round = length(at - vec2(0., .2 * (1. - above))) * 1.1;
    n = vec3(0., 1., 0.);
#else
#if STYLE == 0
    if (round > 1.) discard;
#elif STYLE == 2
    if (round + (noise3(vec3(at * 2.2, vSeed)) - .5) * .8 > .93) discard;
#else
    // 葉の房の形で抜く
    float leaves = noise3(vec3(at * 4.3, vSeed)) * .65 + noise3(vec3(at * 10., vSeed)) * .35;
    if (round + (leaves - .5) * 2. > .86) discard;
#endif
#endif
    vec3 ball = normalize(right * (at.x) + up * at.y + toEye * sqrt(max(1. - dot(at, at), .05)));
    // 円板ごとの丸みが目玉の模様にならないように、写実と水彩は樹冠の丸みを主にする
    n = normalize(ball * (STYLE == 0 ? 1. : .5) + n * (STYLE == 0 ? .25 : 1.));
    rim = min(round, 1.);
  } else if (vPuff.x > 0. && dist < 400.) {
    // 針葉樹の下の縁を削って、枝先にする
    if (vPuff.x + (noise3(vObject * 22.) - .5) * 1.5 > .93) discard;
    rim = vPuff.x;
  }
#endif
  float l = dot(n, sunDir);
  float lit = 1. - cloudShadow(vBase);
  vec3 color = vColor;
  // 下の方と内側は、葉が重なって暗い
  float shade = mix(.35, 1.15, smoothstep(.1, .95, vUp));
#if STYLE == 0
  // 飴のような 2 段の明暗と、光る点
  l = smoothstep(.02, .1, l) * .75 + .25 * smoothstep(.6, .66, l);
  shade = mix(.82, 1.05, smoothstep(.2, .8, vUp));
#elif STYLE == 1
  l = max(l, 0.);
  shade = mix(.8, 1.08, vUp);
#elif STYLE == 2
  float bleed = noise3(vWorld * .23);
  color = mix(color, lin(vec3(.80, .60, .25)), smoothstep(.55, .8, bleed) * .6);
  color = mix(color, lin(vec3(.18, .28, .62)), smoothstep(.45, .2, bleed) * .55);
  l = smoothstep(.1, .3, l + (noise3(vWorld * .9) - .5) * .7) * .8;
#ifndef GRASS
  // 欠けた縁の内側に絵の具が溜まる
  color *= 1. - .3 * smoothstep(.55, .85, rim);
#endif
#else
#ifndef GRASS
  // 葉ごとの明るさと黄色みの違い。近くだけ
  float speck = noise3(vWorld * 1.1) * .6 + noise3(vWorld * 2.9) * .4;
  float close = 1. - smoothstep(150., 400., dist);
  color *= mix(1., .35 + 1.3 * speck, close);
  color *= mix(vec3(1.), vec3(1.2, 1.06, .72), smoothstep(.55, .75, noise3(vWorld * .45)) * close);
#endif
  l = clamp(l * .65 + .25, 0., 1.);
#endif
#if STYLE == 0
  color = mix(color, dot(color, vec3(.3, .6, .1)) * vec3(.45, .62, 1.7), seaDarkness * .8);
  // 夜の木は、地面より暗い影絵にする
  color *= mix(ambientColor * vec3(.95, .92, 1.35) + sunColor * .1, ambientColor + sunColor * .68, l * lit) * shade * (1. - .35 * seaDarkness);
#else
#if STYLE == 1
  float tinted = smoothstep(.45, .75, 1. - min(sunColor.r, min(sunColor.g, sunColor.b)) / max(max(sunColor.r, max(sunColor.g, sunColor.b)), 1e-4));
  color = mix(color, vec3(dot(color, vec3(.3, .55, .15))) * 1.25, tinted * .8);
  color *= mix(vec3(1.), vec3(.45, 1.5, .5), smoothstep(1.5, 2.5, sunColor.b / max(sunColor.r, 1e-4)));
#endif
#ifdef GRASS
  // 木の下の草は暗い
  color *= 1. - .5 * texture(canopyMap, (vBase.xz - canopyFrame.xy) * canopyFrame.z).r;
  // 根元は地面より少し暗く、先は少し明るい
  shade = .8 + .7 * vUp;
#endif
  color *= (sunColor * l * lit * (STYLE == 3 ? 1. : .85) + ambientColor * (.55 + .45 * clamp(n.y * .5 + .5, 0., 1.))) * shade;
#endif
#if STYLE == 3 && !defined(GRASS)
  // 逆光では、縁の葉が明るく透ける
  color += vColor * vec3(1.4, 1.6, .7) * sunColor * pow(max(dot(normalize(vWorld - cameraPosition), sunDir), 0.), 3.) * lit * rim * rim * .35;
#endif
  outColor = vec4(applyFog(color, vWorld), 1.);
  if (echoAim.w > 0.) outColor.rgb += ECHO_COLOR * echoBand(vWorld) * .4;
}`;

/** 地面の森の色。terrain.ts の草地と森の色の間で、遠い木を寄せる先 */
const GROUND: Record<StyleId, THREE.Color> = {
  pictureBook: new THREE.Color(0x6e9f4c),
  lowPoly: new THREE.Color(0x3d9a3e),
  watercolor: new THREE.Color(0x6f9450),
  realistic: new THREE.Color().setRGB(0.035, 0.056, 0.02),
};

/** 草の色。terrain.ts の草地と森の色 (線形) */
const GRASS_COLORS: Record<StyleId, [THREE.Color, THREE.Color]> = {
  pictureBook: [new THREE.Color().setRGB(0.66, 0.76, 0.27, THREE.SRGBColorSpace), new THREE.Color().setRGB(0.2, 0.54, 0.36, THREE.SRGBColorSpace)],
  lowPoly: [new THREE.Color().setRGB(0.5, 0.78, 0.18, THREE.SRGBColorSpace), new THREE.Color().setRGB(0.04, 0.52, 0.36, THREE.SRGBColorSpace)],
  watercolor: [new THREE.Color().setRGB(0.67, 0.78, 0.28, THREE.SRGBColorSpace), new THREE.Color().setRGB(0.1, 0.45, 0.4, THREE.SRGBColorSpace)],
  realistic: [new THREE.Color().setRGB(0.085, 0.118, 0.036), new THREE.Color().setRGB(0.028, 0.055, 0.02)],
};

/** 画風ごとの色 (sRGB): 針葉樹、広葉樹、低木、浜の松 */
const PALETTES: Record<StyleId, number[]> = {
  pictureBook: [0x2f8a62, 0x6fae3e, 0x8fc04a, 0x3f9a5c],
  lowPoly: [0x0b7a58, 0x55b52a, 0x86c22c, 0x12875a],
  watercolor: [0x2c6e68, 0x7a9c3e, 0x93ac48, 0x3d7c5a],
  realistic: [0x1a3020, 0x30431f, 0x424e28, 0x243c28],
};

/** 樹冠の半径の、木の高さに対する割合。TREE_KINDS の順 */
const CROWN = [0.22, 0.36, 0.6, 0.3];

function instanced(shape: THREE.BufferGeometry, capacity: number, grounded = false) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = shape.index;
  for (const [name, attribute] of Object.entries(shape.attributes)) geometry.setAttribute(name, attribute);
  const place = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const form = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 2), 2).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('iPlace', place);
  geometry.setAttribute('iForm', form);
  const ground = new THREE.InstancedBufferAttribute(new Float32Array(grounded ? capacity * 3 : 0), 3).setUsage(THREE.DynamicDrawUsage);
  if (grounded) geometry.setAttribute('iGround', ground);
  geometry.instanceCount = 0;
  let count = 0;
  return {
    geometry,
    clear: () => void (count = 0),
    add(x: number, y: number, z: number, height: number, tint: number, rank: number, slope?: ArrayLike<number>) {
      if (count >= capacity) return;
      place.setXYZW(count, x, y, z, height);
      form.setXY(count, tint, rank);
      if (slope) ground.setXYZ(count, slope[0]!, slope[1]!, slope[2]!);
      count++;
    },
    flush() {
      geometry.instanceCount = count;
      for (const attribute of grounded ? [place, form, ground] : [place, form]) {
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0, count * attribute.itemSize);
        attribute.needsUpdate = true;
      }
    },
  };
}

export interface Body {
  position: { x: number; y: number; z: number };
  length: number;
}

/** 中身か見る所が変わって、作り直す時かを覚えておく */
function createRefresh(step: number) {
  let done = { version: -1, x: Infinity, y: 0, z: Infinity, ox: 0, oz: 0, detail: 1, now: -Infinity };
  return {
    stale: (version: number) => version !== done.version,
    due(version: number, at: Omit<typeof done, 'version'>) {
      const moved =
        Math.hypot(at.x - done.x, at.y - done.y, at.z - done.z) > step || at.ox !== done.ox || at.oz !== done.oz || at.detail !== done.detail;
      if (!moved && (version === done.version || at.now - done.now < ARRIVAL_WAIT)) return false;
      done = { ...at, version };
      return true;
    },
  };
}

export function createForest(lighting: Lighting, style: StyleId, terrain: TerrainSource, quality: CurrentQuality) {
  const source = forestSource(terrain);
  const palette = PALETTES[style];
  const bodies = Array.from({ length: BODIES + 1 }, () => new THREE.Vector4());
  const uniforms = {
    ...lighting,
    bodies: { value: bodies },
    forestTime: { value: 0 },
    density: { value: 1 },
    groundColor: { value: GROUND[style] },
    ...source.canopy,
  };
  const object = new THREE.Group();
  const add = (
    shape: THREE.BufferGeometry,
    capacity: number,
    vertexShader: string,
    colors: (number | THREE.Color)[],
    defines: Record<string, string | number>,
  ) => {
    const batch = instanced(shape, capacity, 'GRASS' in defines);
    const material = shader({
      defines: { ...styleDefines(style), ...defines },
      uniforms: { ...uniforms, colors: { value: colors.map((color) => new THREE.Color(color)) } },
      vertexShader,
      fragmentShader,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(batch.geometry, material);
    mesh.frustumCulled = false;
    object.add(mesh);
    return batch;
  };
  const near = TREE_KINDS.map((kind, index) =>
    add(treeShape(style, kind), NEAR_CAPACITY, treeVertex, palette, { KIND_OF_INSTANCE: index }),
  );
  // 遠い木は 1 回の描画にまとめるので、種類は間引く順の整数部分で渡す
  const far = add(farShape(style), FAR_CAPACITY, treeVertex, palette, { FAR: '', KIND_OF_INSTANCE: 'int(iForm.y)' });
  const grass = add(grassShape(), GRASS_CAPACITY, grassVertex, [...GRASS_COLORS[style], 0, 0], { GRASS: '' });

  const trees = createRefresh(REFILL);
  const tufts = createRefresh(REFILL);
  // 影の地図は広いので、並べ直しより間を空けて描き直す
  const shades = createRefresh(CANOPY_STEP);

  /** 升目の 1 本目の木が reach より遠ければ、升目ごと飛ばせる */
  function* nearCells(x: number, z: number, reach: number) {
    for (const data of source.rings.trees.cells()) {
      if (data.length && Math.hypot(data[0]! - x, data[1]! - z) <= reach + TREE_CELL * 1.5) yield data;
    }
  }

  function fillTrees(x: number, y: number, z: number, origin: World['origin'], detail: number) {
    const low = style === 'lowPoly' ? 3 : 2;
    for (const batch of [...near, far]) batch.clear();
    for (const data of nearCells(x, z, THIN[3] + REFILL)) {
      for (let at = 0; at < data.length; at += TREE_STRIDE) {
        const tx = data[at]!;
        const tz = data[at + 1]!;
        const flat = Math.hypot(tx - x, tz - z);
        if (flat > THIN[3] + REFILL) continue;
        const ground = data[at + low]!;
        const dist = Math.hypot(flat, ground - y);
        const [height, kind, tint, rank] = [data[at + 4]!, data[at + 5]!, data[at + 6]!, data[at + 7]!];
        if (dist < NEAR_END + REFILL) near[kind]!.add(tx - origin.x, ground, tz - origin.z, height, tint, rank);
        const thinned = rank > 0.25 && dist > THIN[1] + REFILL;
        if (dist > NEAR_START - REFILL && !thinned && rank <= detail * 1.1) {
          far.add(tx - origin.x, ground, tz - origin.z, height, tint, kind + Math.min(rank, 0.999));
        }
      }
    }
    for (const batch of [...near, far]) batch.flush();
  }

  function fillGrass(x: number, z: number, origin: World['origin'], detail: number) {
    const low = style === 'lowPoly' ? 3 : 2;
    grass.clear();
    for (const data of source.rings.grass.cells()) {
      for (let at = 0; at < data.length; at += GRASS_STRIDE) {
        const gx = data[at]!;
        const gz = data[at + 1]!;
        if (Math.hypot(gx - x, gz - z) > GRASS_RADIUS + REFILL || data[at + 5]! > detail) continue;
        grass.add(gx - origin.x, data[at + low]!, gz - origin.z, data[at + 4]!, data[at + 5]!, 0, data.subarray(at + 6, at + 9));
      }
    }
    grass.flush();
  }

  function fillCanopy(x: number, z: number, origin: World['origin']) {
    source.clearCanopy(x, z);
    for (const data of nearCells(x, z, CANOPY_REACH)) {
      for (let at = 0; at < data.length; at += TREE_STRIDE) {
        if (Math.abs(data[at]! - x) > CANOPY_REACH || Math.abs(data[at + 1]! - z) > CANOPY_REACH) continue;
        source.addCanopy(data[at]!, data[at + 1]!, data[at + 4]! * CROWN[data[at + 5]!]!);
      }
    }
    source.flushCanopy(origin);
  }

  return {
    object,
    warmUpTargets() {
      return object.children.map((child) => {
        const mesh = child as THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
        const geometry = mesh.geometry.clone();
        geometry.instanceCount = 1;
        const target = new THREE.Mesh(geometry, mesh.material);
        target.frustumCulled = false;
        return target;
      });
    },
    update(world: World, camera: THREE.Camera, whales: readonly Body[]) {
      // 海に潜ると、陸は見えない
      object.visible = camera.position.y > -3;
      if (!object.visible) return;
      const { origin } = world;
      const x = camera.position.x + origin.x;
      const z = camera.position.z + origin.z;
      const y = camera.position.y;
      source.stream(x, z);
      uniforms.forestTime.value = world.time % 1000;
      const { detail } = quality();
      uniforms.density.value = detail;
      const apart = (body: Body) => Math.hypot(body.position.x - camera.position.x, body.position.z - camera.position.z);
      const nearest = [...whales].sort((a, b) => apart(a) - apart(b));
      for (let i = 0; i < BODIES; i++) {
        const body = nearest[i];
        if (body) bodies[i]!.set(body.position.x, body.position.y, body.position.z, body.length * 0.5 + 2);
        else bodies[i]!.w = 0;
      }
      bodies[BODIES]!.set(camera.position.x, camera.position.y, camera.position.z, 6);
      const now = performance.now() / 1000;
      const at = { x, y, z, ox: origin.x, oz: origin.z, detail, now };
      // 1 フレームに並べ直すのは 1 つだけにして、止まって見えないようにする
      if (trees.due(source.rings.trees.version, at)) fillTrees(x, y, z, origin, detail);
      else if (tufts.due(source.rings.grass.version, at)) fillGrass(x, z, origin, detail);
      else if (shades.due(source.rings.trees.version, { ...at, y: 0 })) fillCanopy(x, z, origin);
      // 止まった絵でも、届いた升目を並べ終えるまで描き直す
      if (trees.stale(source.rings.trees.version) || tufts.stale(source.rings.grass.version)) terrain.onChange();
    },
  };
}
