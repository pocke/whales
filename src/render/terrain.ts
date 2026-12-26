import * as THREE from 'three';
import { chunkSize, SAMPLES, TEXELS } from '../sim/terrainChunk';
import { PATTERN_PERIOD } from '../sim/terrainWaves';
import { MAX_LEVEL } from '../sim/terrainLod';
import type { World } from '../sim/world';
import { COMMON } from './glsl';
import { shader, type Lighting } from './material';
import { createSea } from './sea';
import { styleDefines, type StyleId } from './style';
import { CHUNK_VERTEX, chunkGrid, createBatch, createTerrainUniforms, updateTerrainUniforms, type TerrainUniforms } from './terrainBatch';
import type { TerrainSource } from './terrainSource';

/** すその深さは、チャンクの 1 辺のこの割合 */
const SKIRT_DEPTH = 0.03;

const vertexShader = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
${CHUNK_VERTEX}
uniform vec2 morphRanges[${MAX_LEVEL + 1}];
uniform int meshStride[${MAX_LEVEL + 2}];
uniform vec2 patternOffset;
out vec3 vWorld;
out vec2 vTexel;
out float vMorph, vMoisture;
flat out int vLayer;
#if STYLE == 1
flat out float vStride, vSpacing; // 格子 1 マスのテクセル数と、1 テクセルの長さ (m)
flat out vec2 vMorphRange;
#else
out vec2 vCoarseNormal;
#endif

float heightAt(ivec2 t, int layer) { return texelFetch(heightMap, ivec3(t, layer), 0).r; }

// 1 段粗いチャンクが焼くのと同じ、2 テクセル離れた高さの中央差分の法線 (x, z)。
// 端では外側の高さが無い。片側の差分は隣のチャンクと食い違うので、隣と一致する焼いた法線の傾きを使う
vec2 coarseNormalAt(ivec2 t, int layer, float size, vec2 baked) {
  ivec2 low = max(t - 2, 0), high = min(t + 2, ${TEXELS});
  float up = 4. * size / ${TEXELS}.;
  vec2 bakedDrop = baked * up / sqrt(max(1. - dot(baked, baked), 1e-4));
  vec2 drop = vec2(
    high.x - low.x < 4 ? bakedDrop.x : heightAt(ivec2(low.x, t.y), layer) - heightAt(ivec2(high.x, t.y), layer),
    high.y - low.y < 4 ? bakedDrop.y : heightAt(ivec2(t.x, low.y), layer) - heightAt(ivec2(t.x, high.y), layer)
  );
  return drop / length(vec3(drop.x, up, drop.y));
}

#if STYLE == 1
/**
 * 陸は格子の間隔が step の三角形を 1 枚の平らな面にする。海の底は、上に置く物がずれないように元の高さのまま。
 * 面が大きいと谷や斜面で本当の地面より高くなり、地面に沿って泳ぐクジラやカメラが潜るので、
 * 持ち上げは 4m まで (超える所は面が折れる) にして、陸を少し低くする
 */
float faceted(ivec2 t, int layer, int step) {
  float h = heightAt(t, layer);
  ivec2 r = t % step;
  if (r.x != 0 || r.y != 0) {
    ivec2 low = t - r;
    ivec2 e0 = low, e1 = low + step * ivec2(min(r.x, 1), min(r.y, 1));
    if (r.x != 0 && r.y != 0) {
      e0 = low + ivec2(step, 0);
      e1 = low + ivec2(0, step);
    }
    float flatHeight = (heightAt(e0, layer) + heightAt(e1, layer)) * .5;
    h = mix(h, min(flatHeight, h + 4.), smoothstep(2., 30., flatHeight));
  }
  return h - clamp(h * .5, 0., 10.);
}
#endif

void main() {
  Chunk c = chunk();
  ivec2 t = ivec2(position.xy);
  int level = int(c.level);
  vec2 xz = c.offset + vec2(t) * c.size / ${TEXELS}.;
  float k = level < ${MAX_LEVEL} ? clamp((distance(xz, cameraPosition.xz) - morphRanges[level].x) / (morphRanges[level].y - morphRanges[level].x), 0., 1.) : 0.;
  vec4 texel = texelFetch(heightMap, ivec3(t, c.layer), 0);
  float h = texel.r;

#if STYLE == 1
  h = faceted(t, c.layer, meshStride[level] * 2);
#endif

  // 1 段粗いチャンクの格子に無い頂点は、粗い方の辺の上へ高さを寄せる
  int parentStep = 2 * meshStride[level + 1];
  ivec2 r = t % parentStep;
#if STYLE == 1
  // 粗い格子にある頂点も、親は面をまとめて高さを変えるので、同じように寄せる
  if (k > 0.) {
#else
  if (k > 0. && (r.x != 0 || r.y != 0)) {
#endif
    ivec2 low = t - r;
    ivec2 e0 = low, e1 = low + parentStep * ivec2(min(r.x, 1), min(r.y, 1));
    if (r.x != 0 && r.y != 0) {
      e0 = low + ivec2(parentStep, 0);
      e1 = low + ivec2(0, parentStep);
    }
#if STYLE == 1
    // 粗い方も陸の面をまとめるので、寄せる先もまとめた後の高さにする
    h = mix(h, (faceted(e0, c.layer, parentStep * 2) + faceted(e1, c.layer, parentStep * 2)) * .5, k);
#else
    h = mix(h, (heightAt(e0, c.layer) + heightAt(e1, c.layer)) * .5, k);
#endif
  }
#if STYLE == 1
  vStride = float(meshStride[level]);
  vSpacing = c.size / ${TEXELS}.;
  vMorphRange = level < ${MAX_LEVEL} ? morphRanges[level] : vec2(1e9, 2e9);
#endif
  h -= position.z * c.size * ${SKIRT_DEPTH};
#if STYLE != 1
  vCoarseNormal = k > 0. ? coarseNormalAt(t, c.layer, c.size, texel.gb) : texel.gb;
#endif

  vWorld = vec3(xz.x, h, xz.y);
  vTexel = vec2(t);
  vMorph = k;
  vMoisture = texel.a;
  vLayer = c.layer;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.);
  #include <logdepthbuf_vertex>
}`;

// 写実の色は線形の反射率で、強い太陽光とトーンマッピングを前提にする
const fragmentShader = /* glsl */ `
#include <logdepthbuf_pars_fragment>
${COMMON}
uniform sampler2DArray heightMap;
uniform sampler2D detailMap;
uniform vec2 patternOffset;
in vec3 vWorld;
in vec2 vTexel;
in float vMorph, vMoisture;
flat in int vLayer;
#if STYLE == 1
flat in float vStride, vSpacing;
flat in vec2 vMorphRange;

/** この画素を含む、格子の間隔が stride の三角形の中心 (テクセル座標) */
vec2 faceCenter(float stride) {
  vec2 cell = floor(vTexel / stride);
  vec2 within = vTexel / stride - cell;
  return (cell + (within.x + within.y < 1. ? 1. / 3. : 2. / 3.)) * stride;
}
#else
in vec2 vCoarseNormal;
#endif
out vec4 outColor;

// 1 段粗いチャンクのテクスチャと同じ間隔で、高さと湿り気を補間する
vec4 coarseTexel(vec2 t) {
  vec2 p = t * .5;
  ivec2 i = min(ivec2(p), ivec2(${TEXELS / 2 - 1}));
  vec2 f = p - vec2(i);
  i *= 2;
  return mix(
    mix(texelFetch(heightMap, ivec3(i, vLayer), 0), texelFetch(heightMap, ivec3(i + ivec2(2, 0), vLayer), 0), f.x),
    mix(texelFetch(heightMap, ivec3(i + ivec2(0, 2), vLayer), 0), texelFetch(heightMap, ivec3(i + ivec2(2, 2), vLayer), 0), f.x),
    f.y);
}

void main() {
  #include <logdepthbuf_fragment>
  float dist = length(cameraPosition - vWorld);
  vec2 p = vWorld.xz + patternOffset;

#if STYLE == 1
  vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
  if (n.y < 0.) n = -n;
  // 色は面の中心で決め、面の中では変えない。1 段粗いチャンクに替わるところは、粗い面の色へ寄せておく
  vec2 center = faceCenter(vStride * 2.);
  vec3 faceAt = vWorld + vec3((center.x - vTexel.x) * vSpacing, 0., (center.y - vTexel.y) * vSpacing);
  float morph = clamp((distance(faceAt.xz, cameraPosition.xz) - vMorphRange.x) / (vMorphRange.y - vMorphRange.x), 0., 1.);
  vec4 texel = textureLod(heightMap, vec3((center + .5) / ${SAMPLES}., float(vLayer)), 0.);
  if (morph > 0.) {
    vec2 coarse = faceCenter(vStride * 4.);
    texel = mix(texel, textureLod(heightMap, vec3((coarse + .5) / ${SAMPLES}., float(vLayer)), 0.), morph);
  }
  // p を面の中心に置き換えると、面の境目で微分が跳ねて 1 画素の線が出るので、面の値は別の座標で読む
  vec2 face = p + (center - vTexel) * vSpacing;
  vec2 coarseP = morph > 0. ? p + (faceCenter(vStride * 4.) - vTexel) * vSpacing : face;
  // 面ごとのばらつき。色の明るさと、境目の高さや湿り気をずらすのに使う
  float jitter = mix(
    hash2(ivec2(floor(face * .25)) & ivec2(${PATTERN_PERIOD / 4 - 1})),
    hash2(ivec2(floor(coarseP * .25)) & ivec2(${PATTERN_PERIOD / 4 - 1})), morph);
  float h = texel.r;
  faceAt.y = h;
  float moisture = texel.a;
#else
  vec4 texel = texture(heightMap, vec3((vTexel + .5) / ${SAMPLES}., float(vLayer)));
  if (vMorph > 0.) {
    vec4 coarse = coarseTexel(vTexel);
    coarse.gb = vCoarseNormal;
    texel = mix(texel, coarse, vMorph);
  }
  float h = texel.r;
  vec3 n = vec3(texel.g, sqrt(max(0., 1. - dot(texel.gb, texel.gb))), texel.b);
  float moisture = texel.a;
#endif

#if STYLE == 1
  float nz = mix(textureLod(detailMap, face / 2048., 0.).r, textureLod(detailMap, coarseP / 2048., 0.).r, morph);
#else
  float nz = texture(detailMap, p / 2048.).r;
#endif
  float sl = n.y;

#if STYLE == 3
  vec3 sand = vec3(.36, .30, .20), grass = vec3(.075, .105, .032), forest = vec3(.018, .038, .014), rock = vec3(.15, .13, .115), snow = vec3(.82, .86, .92);
  const float edge = .07;
#elif STYLE == 0
  vec3 sand = lin(vec3(.97, .89, .68)), grass = lin(vec3(.62, .80, .38)), forest = lin(vec3(.27, .58, .38)), rock = lin(vec3(.62, .58, .62)), snow = vec3(.93, .95, 1.);
  const float edge = .025;
#elif STYLE == 1
  vec3 sand = lin(vec3(1., .78, .36)), grass = lin(vec3(.50, .78, .18)), forest = lin(vec3(.04, .52, .36)), rock = lin(vec3(.72, .40, .34)), snow = vec3(.96, .97, 1.);
  const float edge = .015;
#else
  vec3 sand = lin(vec3(.93, .78, .50)), grass = lin(vec3(.67, .78, .28)), forest = lin(vec3(.10, .45, .40)), rock = lin(vec3(.54, .42, .62)), snow = vec3(.93, .94, .95);
  const float edge = .08;
#endif

  float woods = moisture + (nz - .5) * .3;
#if STYLE == 1
  woods += (jitter - .5) * .14;
#endif
  vec3 color = mix(grass, forest, smoothstep(.5 - edge, .5 + edge, woods));
#if STYLE == 2
  // 黄土と青の絵の具が、面の中に滲んで混ざる
  color = mix(color, lin(vec3(.82, .58, .22)), smoothstep(.52, .74, texture(detailMap, p / 1024.).g) * .7);
  color = mix(color, lin(vec3(.20, .30, .60)), smoothstep(.55, .76, texture(detailMap, mat2(1., 1., -1., 1.) * p / 2048.).r) * .6);
#endif

#if STYLE == 3
  // 近くだけ、木立のまだら模様と起伏を繰り返しのテクスチャで足す
  float near = exp(-dist / 2500.);
  vec4 canopy = texture(detailMap, p / 256.);
  vec4 grain = texture(detailMap, p / 64.);
  color *= mix(1., .45 + 1.5 * canopy.g * (.4 + 1.2 * grain.g), near);
  color = mix(color, vec3(.12, .10, .05), smoothstep(.55, .8, nz) * .45);
  vec2 bump = (texture(detailMap, p / 512.).ba - .5) * .7 + (canopy.ba - .5) * .5 * near + (grain.ba - .5) * .35 * exp(-dist / 600.);
  vec3 shadingNormal = normalize(n - vec3(bump.x, 0., bump.y));
  // 岩肌の横じま
  rock *= .8 + .4 * texture(detailMap, vec2(h / 180., p.x / 2048.)).g;
#else
  vec3 shadingNormal = n;
#endif

  color = mix(color, rock, smoothstep(0., edge * 2.2, (h - 520.) / 900. - (sl - .72) * 1.1 + (nz - .5) * .4));
  color = mix(color, snow, smoothstep(0., edge * 1.8, (h - 1020.) / 500. + (sl - .75) * 1.2 + (nz - .5) * .5));
#if STYLE == 1
  // 砂浜の縁は面の中の高さも混ぜて、三角形の並びより緩い線にする
  color = mix(sand, color, smoothstep(3., 13., mix(h, max(vWorld.y, h - 10.), .7) + (nz - .5) * 8. + (fract(jitter * 7.) - .5) * 3.));
#else
  color = mix(sand, color, smoothstep(STYLE == 3 ? 3. : 6., STYLE == 3 ? 10. : 11., h + (nz - .5) * 8.));
#endif
  color = mix(color, sand * .55, smoothstep(0., 40., -h));

#if STYLE == 1
  // 遠くは面の傾きの差がもやに埋もれるので、陰影を付けるときの起伏だけを強める
  shadingNormal = normalize(n * vec3(1., 1. / (1. + 3. * smoothstep(800., 6000., dist)), 1.));
#endif
  float l = dot(shadingNormal, sunDir);
#if STYLE == 0
  l = mix(smoothstep(.12, .32, l) * .75 + smoothstep(.55, .75, l) * .25, max(l, 0.), .3);
#elif STYLE == 2
  l += (texture(detailMap, p / 512.).r - .5) * .5;
  l = smoothstep(.16, .24, l) * .75 + smoothstep(.55, .75, l) * .25;
#else
  l = max(l, 0.);
#endif
#if STYLE == 1
  // 光に色が付く時刻は、地の色を明るさだけに寄せて光と影の色を出す
  float tinted = smoothstep(.45, .75, 1. - min(sunColor.r, min(sunColor.g, sunColor.b)) / max(max(sunColor.r, max(sunColor.g, sunColor.b)), 1e-4));
  color = mix(color, vec3(dot(color, vec3(.3, .55, .15))) * 1.25, tinted * .8);
  // 夜の陸は空の藍と分かれる、暗い青緑にする
  float moonlit = smoothstep(1.5, 2.5, sunColor.b / max(sunColor.r, 1e-4));
  color *= mix(vec3(1.), vec3(.45, 1.5, .5), moonlit);
  // 同じ向きの面が並んでも 1 枚ずつ見分けられるように、面ごとに明るさを少し変える
  color *= .91 + .18 * jitter;
#endif
#if STYLE == 1
  float lit = 1. - cloudShadow(faceAt);
#else
  float lit = 1. - cloudShadow(vWorld);
#endif
  float glimmer = 0.;
#if STYLE != 1
  if (vWorld.y < 0.) {
    // 砂紋と、水面で集まった光
    vec2 warp = texture(detailMap, p / 64.).ba - .5;
    float ripples = sin((p.x * .83 + p.y * .55) * 1.9 + warp.x * 9.) * sin((p.y * .9 - p.x * .2) * .45 + warp.y * 7.);
    float sandy = smoothstep(.55, .9, shadingNormal.y) * exp(-dist / 90.) * smoothstep(0., 3., -vWorld.y);
    color *= 1. + ripples * .22 * sandy;
    // 岩の露出した所
    float stones = smoothstep(.56, .68, texture(detailMap, p / 128.).g + .25 * (texture(detailMap, p / 32.).r - .5));
    color = mix(color, rock * .55, stones * .8);
    glimmer = caustic(vWorld) * lit;
  }
#endif
  color *= sunColor * l * lit * (STYLE == 3 ? 1. : .85) + ambientColor * (.55 + .45 * shadingNormal.y);
  color *= 1. + glimmer * 2.2 * clamp(shadingNormal.y, 0., 1.);
#if STYLE == 1
  // LOD が替わるところでもやの濃さが跳ばないように、粗い面の中心へ寄せる
  vec3 hazy = applyFog(color, vWorld, mix(faceAt, vec3(coarseP.x - patternOffset.x, faceAt.y, coarseP.y - patternOffset.y), morph));
#else
  vec3 hazy = applyFog(color, vWorld);
#endif
#if STYLE == 1
  // もやは面どうしの明るさの差も消すので、もやの後にも平らな地面との差を掛ける
  hazy *= 1. + clamp(dot(shadingNormal, sunDir) - sunDir.y, -.6, .3) * .28 * lit * smoothstep(1500., 7000., dist);
#endif
  // 音の波には、等高線で形が浮かぶ
  if (echoAim.w > 0.) {
#if STYLE == 1
    // h は面の中で一定なので、線は画素の高さから引く
    float contour = vWorld.y / 30.;
#else
    float contour = h / 30.;
#endif
    float line = 1. - smoothstep(0., 1.6, abs(fract(contour + .5) - .5) / max(fwidth(contour), 1e-4));
    hazy += ECHO_COLOR * echoBand(vWorld) * (.25 + 1.5 * line);
  }
  outColor = vec4(hazy, 1);
}`;

/** メッシュの格子の間隔 (テクセル数)。添字はレベル */
const strides = (style: StyleId) =>
  // ローポリは、遠くの山でも面が見える大きさにする
  Array.from({ length: MAX_LEVEL + 2 }, () => (style === 'lowPoly' ? 8 : 2));

function createLand(source: TerrainSource, origin: World['origin'], uniforms: TerrainUniforms, style: StyleId) {
  const meshStride = strides(style);
  const levelStrides = meshStride.slice(0, MAX_LEVEL + 1);
  return [...new Set(levelStrides)].map((stride) =>
    createBatch(
      source,
      origin,
      chunkGrid(TEXELS / stride, true),
      shader({
        defines: styleDefines(style),
        uniforms: { ...uniforms, meshStride: { value: meshStride } },
        vertexShader,
        fragmentShader,
      }),
      (chunk) => [chunk.minHeight - chunkSize(chunk.level) * SKIRT_DEPTH, chunk.maxHeight],
      // 水面より上からは、全部が海の底にあるチャンクは見えない
      (chunk, camera) => levelStrides[chunk.level] === stride && (chunk.maxHeight > -2 || camera.position.y < 3),
    ),
  );
}

/** 地形と海。高さは source を画風の間で共有し、update は描く前に毎回呼ぶ */
export function createTerrainView(lighting: Lighting, style: StyleId, source: TerrainSource) {
  const uniforms = createTerrainUniforms(lighting, source);
  const origin = { x: 0, z: 0 };
  const object = new THREE.Group();
  object.add(createSea(source, origin, uniforms, style), ...createLand(source, origin, uniforms, style));
  return {
    object,
    update(state: World) {
      Object.assign(origin, state.origin);
      updateTerrainUniforms(uniforms, state);
    },
  };
}
