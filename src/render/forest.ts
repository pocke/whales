import * as THREE from 'three';
import { GRASS_STRIDE, TREE_KINDS, TREE_STRIDE } from '../sim/forest';
import type { World } from '../sim/world';
import type { CurrentQuality } from '../settings/quality';
import { farShape, grassShape, treeShape } from './forestShapes';
import { forestSource, GRASS_RADIUS } from './forestSource';
import { COMMON } from './glsl';
import { shader, type Lighting } from './material';
import { RIFT_CLIP_PARS } from './riftClip';
import { styleDefines, type StyleId } from './style';
import type { TerrainSource } from './terrainSource';

/** この距離の間で、近くの形から遠くの形へ画素を入れ替える */
const NEAR_START = 320;
const NEAR_END = 400;
/** 遠くは木を減らして、地面の森の色に溶かす */
const THIN = [500, 1300, 1450, 1750] as const;
/** これだけカメラが動いたら、並べ直す。並べる範囲はこの分だけ広く取る */
const REFILL = 24;
const NEAR_CAPACITY = 2600;
const FAR_CAPACITY = 20_000;
const GRASS_CAPACITY = 12_000;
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
out vec3 vWorld, vColor, vNormal, vBase;
out float vUp, vSwap, vLeaf;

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
  vec3 n = normal;
  float leaf = 1.;
#ifdef FAR
  // 八面体を、針葉樹は下の太いとがった形、ほかは丸い形にする
  float conifer = float(KIND_OF_INSTANCE == 0);
  float radius = conifer > .5 ? .22 : KIND_OF_INSTANCE == 2 ? .6 : .34;
  // 胴は地面の近くから立ち上げて、浮いたひし形に見えないようにする
  float foot = conifer > .5 ? .7 : .55;
  float waist = conifer > .5 ? .22 : .68;
  n = normalize(vec3(position.x, position.y > .75 ? .8 : position.y > .25 ? .3 : -.2, position.z));
  local.xz *= radius * (local.y < .25 ? foot : 1.);
  local.y = local.y > .75 ? .97 : local.y < .25 ? -.1 : waist;
#else
  leaf = crown;
#endif
  mat2 spin = turn(iForm.x * 40.);
  local.xz = spin * local.xz;
  n.xz = spin * n.xz;
  vUp = local.y;
  local *= vec3(height * wide, height * bent.y, height * wide);
  float gust = sin(forestTime * 1.3 + base.x * .07 + base.z * .05) + .5 * sin(forestTime * 2.9 + base.x * .21);
  local.xz += (vec2(.012, .008) * gust * height + bent.xz) * max(vUp, 0.) * max(vUp, 0.);
  vWorld = base + local * step(.001, shown);
  vBase = base + vec3(0., height * .5, 0.);
  vNormal = n;
  vSwap = swap;
  vLeaf = leaf;
  vec3 color = colors[KIND_OF_INSTANCE] * (.8 + .45 * fract(iForm.x * 13.7));
  // 同じ種類でも、黄色みの違いを付ける
  color *= mix(vec3(1.), vec3(1.25, 1.08, .7), smoothstep(.6, 1., fract(iForm.x * 5.3)));
  vColor = mix(colors[0] * .45 + vec3(.02, .008, 0.), color, leaf);
  gl_Position = shown > 0. ? projectionMatrix * viewMatrix * vec4(vWorld, 1.) : vec4(2., 2., 2., 1.);
  #include <logdepthbuf_vertex>
}`;

const grassVertex = /* glsl */ `
${PARS}
uniform vec3 colors[4];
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
  vNormal = vec3(0., 1., 0.);
  vSwap = 0.;
  vLeaf = 0.;
  vColor = colors[0] * (.85 + .35 * fract(iForm.x * 7.3)) * mix(vec3(1.), vec3(1.3, 1.1, .6), smoothstep(.6, 1., fract(iForm.x * 3.1)));
  gl_Position = grown > 0. ? projectionMatrix * viewMatrix * vec4(vWorld, 1.) : vec4(2., 2., 2., 1.);
  #include <logdepthbuf_vertex>
}`;

const fragmentShader = /* glsl */ `
#include <logdepthbuf_pars_fragment>
${COMMON}
${RIFT_CLIP_PARS}
uniform float seaDarkness;
in vec3 vWorld, vColor, vNormal, vBase;
in float vUp, vSwap, vLeaf;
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
  if (riftKept(vWorld) < 0.) discard;
  float dist = length(vWorld - cameraPosition);
#if STYLE == 3 && !defined(GRASS) && !defined(FAR)
  // 葉の塊の縁を欠けさせて、多面体の輪郭を崩す
  float rim = abs(dot(normalize(vNormal), normalize(cameraPosition - vWorld)));
  if (vLeaf > .5 && dist < 220. && rim < .5 && noise3(vWorld * 1.7) > .34 + rim) discard;
#endif
#if STYLE == 2 && !defined(GRASS)
  // 縁を大きなむらで欠けさせて、角のないにじんだ塊にする
  float wet = abs(dot(normalize(vNormal), normalize(cameraPosition - vWorld)));
  if (vLeaf > .5 && dist < 500. && wet < .62 && noise3(vWorld * .8) + .4 * noise3(vWorld * 2.6) > .42 + wet) discard;
#endif
#if STYLE == 1
  vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
#else
  vec3 n = normalize(vNormal);
#ifdef GRASS
  n = vec3(0., 1., 0.);
#endif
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
  // 欠けた縁の内側に絵の具が溜まる
  color *= 1. - .3 * smoothstep(.75, .35, abs(dot(n, normalize(cameraPosition - vWorld))));
#else
#ifndef GRASS
  // 葉の塊のまだら。近くだけ
  float leaves = noise3(vWorld * 1.3) * .65 + noise3(vWorld * 3.1) * .35;
  color *= mix(1., .1 + 1.8 * leaves, 1. - smoothstep(150., 400., dist));
#endif
  l = clamp(l * .65 + .25, 0., 1.);
#endif
#if STYLE == 0
  color = mix(color, dot(color, vec3(.3, .6, .1)) * vec3(.45, .62, 1.7), seaDarkness * .8);
  color *= mix(ambientColor * vec3(.95, .92, 1.35) + sunColor * .1, ambientColor + sunColor * .68, l * lit) * shade;
#else
#if STYLE == 1
  float tinted = smoothstep(.45, .75, 1. - min(sunColor.r, min(sunColor.g, sunColor.b)) / max(max(sunColor.r, max(sunColor.g, sunColor.b)), 1e-4));
  color = mix(color, vec3(dot(color, vec3(.3, .55, .15))) * 1.25, tinted * .8);
  color *= mix(vec3(1.), vec3(.45, 1.5, .5), smoothstep(1.5, 2.5, sunColor.b / max(sunColor.r, 1e-4)));
#endif
#ifdef GRASS
  // 根元は影、先は光が当たって明るい
  shade = .6 + .85 * vUp;
#endif
  color *= (sunColor * l * lit * (STYLE == 3 ? 1. : .85) + ambientColor * (.55 + .45 * clamp(n.y * .5 + .5, 0., 1.))) * shade;
#endif
#if STYLE == 3
  // 逆光では葉が透ける
  color += vColor * sunColor * pow(max(dot(normalize(vWorld - cameraPosition), sunDir), 0.), 4.) * .5 * lit * vUp;
#endif
  outColor = vec4(applyFog(color, vWorld), 1.);
  if (echoAim.w > 0.) outColor.rgb += ECHO_COLOR * echoBand(vWorld) * .4;
}`;

/** 画風ごとの色 (sRGB): 針葉樹、広葉樹、低木、浜の松、草 */
const PALETTES: Record<StyleId, { trees: number[]; grass: number }> = {
  pictureBook: { trees: [0x2f8a62, 0x6fae3e, 0x8fc04a, 0x3f9a5c], grass: 0xa9c945 },
  lowPoly: { trees: [0x0b7a58, 0x55b52a, 0x86c22c, 0x12875a], grass: 0x86c62e },
  watercolor: { trees: [0x2c6e68, 0x7a9c3e, 0x93ac48, 0x3d7c5a], grass: 0xaabd4c },
  realistic: { trees: [0x1a3020, 0x34481f, 0x485428, 0x243c28], grass: 0x5a6b30 },
};

function instanced(shape: THREE.BufferGeometry, capacity: number) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = shape.index;
  for (const [name, attribute] of Object.entries(shape.attributes)) geometry.setAttribute(name, attribute);
  const place = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const form = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 2), 2).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('iPlace', place);
  geometry.setAttribute('iForm', form);
  geometry.instanceCount = 0;
  let count = 0;
  return {
    geometry,
    clear: () => void (count = 0),
    add(x: number, y: number, z: number, height: number, tint: number, rank: number) {
      if (count >= capacity) return;
      place.setXYZW(count, x, y, z, height);
      form.setXY(count, tint, rank);
      count++;
    },
    flush() {
      geometry.instanceCount = count;
      for (const attribute of [place, form]) {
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

export function createForest(lighting: Lighting, style: StyleId, terrain: TerrainSource, quality: CurrentQuality) {
  const source = forestSource(terrain);
  const palette = PALETTES[style];
  const bodies = Array.from({ length: BODIES + 1 }, () => new THREE.Vector4());
  const uniforms = {
    ...lighting,
    bodies: { value: bodies },
    forestTime: { value: 0 },
    density: { value: 1 },
  };
  const object = new THREE.Group();
  const add = (
    shape: THREE.BufferGeometry,
    capacity: number,
    vertexShader: string,
    colors: number[],
    defines: Record<string, string | number>,
  ) => {
    const batch = instanced(shape, capacity);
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
    add(treeShape(style, kind), NEAR_CAPACITY, treeVertex, palette.trees, { KIND_OF_INSTANCE: index }),
  );
  // 遠い木は 1 回の描画にまとめるので、種類は間引く順の整数部分で渡す
  const far = add(farShape(), FAR_CAPACITY, treeVertex, palette.trees, { FAR: '', KIND_OF_INSTANCE: 'int(iForm.y)' });
  const grass = add(grassShape(), GRASS_CAPACITY, grassVertex, [palette.grass, 0, 0, 0], { GRASS: '' });

  let filled = { trees: -1, grass: -1, x: Infinity, y: 0, z: Infinity, ox: 0, oz: 0, density: 1 };

  function fill(x: number, y: number, z: number, origin: World['origin'], detail: number) {
    const low = style === 'lowPoly' ? 3 : 2;
    for (const batch of [...near, far]) batch.clear();
    for (const data of source.rings.trees.cells()) {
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
    grass.clear();
    for (const data of source.rings.grass.cells()) {
      for (let at = 0; at < data.length; at += GRASS_STRIDE) {
        const gx = data[at]!;
        const gz = data[at + 1]!;
        if (Math.hypot(gx - x, gz - z) > GRASS_RADIUS + REFILL || data[at + 5]! > detail) continue;
        grass.add(gx - origin.x, data[at + low]!, gz - origin.z, data[at + 4]!, data[at + 5]!, 0);
      }
    }
    grass.flush();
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
      const { trees, grass: tufts } = source.rings;
      const moved = Math.hypot(x - filled.x, y - filled.y, z - filled.z) > REFILL;
      if (moved || trees.version !== filled.trees || tufts.version !== filled.grass || origin.x !== filled.ox || origin.z !== filled.oz || detail !== filled.density) {
        filled = { trees: trees.version, grass: tufts.version, x, y, z, ox: origin.x, oz: origin.z, density: detail };
        fill(x, y, z, origin, detail);
      }
    },
  };
}
