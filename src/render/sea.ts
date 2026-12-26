import * as THREE from 'three';
import { PATTERN_PERIOD, WAVES, wavePhase } from '../sim/terrainWaves';
import { chunkSize, SAMPLES, TEXELS } from '../sim/terrainChunk';
import { COMMON } from './glsl';
import { REALISTIC_SEA_PARS, SWELL_GLSL, SWELL_REACH, type RealisticSea } from './realisticSea';
import { SEA_GLOW_SPOTS, shader } from './material';
import { SEA_SPLASH_PARS } from './seaSplash';
import { styleDefines, type StyleId } from './style';
import { chunkOffset } from '../sim/terrainPlacement';
import { CHUNK_VERTEX, chunkGrid, createBatch, type TerrainUniforms } from './terrainBatch';
import type { DrawChunk, TerrainSource } from './terrainSource';

/** sim/terrainWaves.ts の waveHeight と同じ式。p は patternOffset を足した座標 */
const WAVE_GLSL = /* glsl */ `
uniform float wavePhases[${WAVES.length}];
float waveHeight(vec2 p) {
  return ${WAVES.map(
    ({ kx, kz, amplitude }, i) =>
      `${amplitude.toFixed(4)} * sin(fract(dot(p, vec2(${kx}., ${kz}.)) / ${PATTERN_PERIOD}.) * 6.283185307 + wavePhases[${i}])`,
  ).join(' + ')};
}`;

const vertexShader = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
${CHUNK_VERTEX}
${WAVE_GLSL}
${SWELL_GLSL}
uniform vec2 patternOffset;
out vec3 vWorld;
out vec2 vTexel;
flat out int vLayer;
#if STYLE == 1
flat out float vSpacing;
#endif
void main() {
  Chunk c = chunk();
  vec2 xz = c.offset + position.xy * c.size / ${TEXELS}.;
  // 遠くは格子が波より粗くなるので、平らにする
  float fade = 1. - smoothstep(200., 600., distance(xz, cameraPosition.xz));
  float y = fade > 0. ? waveHeight(xz + patternOffset) * fade : 0.;
#if STYLE == 3
  float raised = swellFade(vec3(xz.x, 0., xz.y));
  if (raised > 0.) y += swell(xz + patternOffset, 0.).z * raised;
#endif
  vWorld = vec3(xz.x, y, xz.y);
  vTexel = position.xy;
#if STYLE == 1
  vSpacing = c.size / ${TEXELS}.;
#endif
  vLayer = c.layer;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.);
  #include <logdepthbuf_vertex>
}`;

const fragmentShader = /* glsl */ `
#include <logdepthbuf_pars_fragment>
${COMMON}
uniform sampler2DArray heightMap;
uniform sampler2D detailMap;
uniform vec2 patternOffset;
uniform float time;
uniform float rainRipple, seaDarkness, sunVeil;
uniform vec3 auroraShine, seaGlowBounds;
uniform vec4 seaGlow[${SEA_GLOW_SPOTS}];
uniform int seaGlowCount;
in vec3 vWorld;
in vec2 vTexel;
flat in int vLayer;
#if STYLE == 1
flat in float vSpacing;
#endif
out vec4 outColor;
${SEA_SPLASH_PARS}

// テクスチャの繰り返しの幅が PATTERN_PERIOD を割り切れば、原点の移動で模様は動かない
vec2 ripple(vec2 p, float period, vec2 speed) {
  return texture(detailMap, (p + speed * time) / period).ba - .5;
}

#if STYLE == 1
float bob(ivec2 id, int columns) {
  ivec2 key = id & (columns - 1);
  return sin(hash2(key) * 6.283 + time * (.7 + .8 * hash2(key.yx + 17)));
}

/**
 * 頂点が上下する三角形の網の、1 枚の面の傾き (xy) と中心 (zw)。正方形を、隣と向きを変えた対角線で 2 つに分ける。
 * 正方形の辺がチャンクの境目に重なるので、面の中心で読んだ深さが境目の左右で食い違わない。
 * size は PATTERN_PERIOD を偶数回で割り切る長さにする
 */
vec4 facet(vec2 p, float size) {
  int columns = int(${PATTERN_PERIOD}. / size + .5);
  ivec2 cell = ivec2(floor(p / size));
  vec2 f = fract(p / size);
  // 開けた海は画面のほとんどを占めるので、4 隅のうち面の 3 頂点だけを揺らして求める
  bool even = ((cell.x + cell.y) & 1) == 0;
  bool second = even ? f.x + f.y >= 1. : f.x <= f.y;
  ivec2 third = even ? ivec2(second) : ivec2(!second, second);
  float a = bob(cell + (even ? ivec2(1, 0) : ivec2(0)), columns);
  float b = bob(cell + (even ? ivec2(0, 1) : ivec2(1)), columns);
  float t = bob(cell + third, columns);
  vec2 slope, center;
  if (even) {
    slope = second ? vec2(t - b, t - a) : vec2(a - t, b - t);
    center = vec2(second ? 2. / 3. : 1. / 3.);
  } else {
    slope = second ? vec2(b - t, t - a) : vec2(t - a, b - t);
    center = second ? vec2(1. / 3., 2. / 3.) : vec2(2. / 3., 1. / 3.);
  }
  return vec4(slope, (vec2(cell) + center) * size);
}

/** 面の中心から決まる、面ごとの 0..1 の値 */
float facetTone(vec2 center) {
  return hash2(ivec2(floor(center * .25)) & ivec2(${PATTERN_PERIOD / 4 - 1}));
}

/**
 * 遠いほど大きい面にして、1 枚の見かけの大きさを保つ。
 * 大きい面へ移る割合は小さい面の中心の距離で決めるので、面の中では同じ値になる。
 * 段の境目の画素では、中心の距離がずれていても割合が 1 になっているように、1 に届くのを早める
 */
vec4 facets(vec2 p, float dist, out float tone) {
  float level = floor(max(log2(dist / 200.), 0.));
  float size = 32. * exp2(level);
  vec4 face = facet(p, size);
  tone = facetTone(face.zw);
  float centerLevel = log2(length(vec3(face.zw - patternOffset - cameraPosition.xz, cameraPosition.y)) / 200.);
  float next = smoothstep(.6, .85, centerLevel - level);
  if (next > 0.) {
    vec4 larger = facet(p, size * 2.);
    tone = mix(tone, facetTone(larger.zw), next);
    face = mix(face, larger, next);
  }
  return face;
}
#endif

#if STYLE == 0
/**
 * 段ごとに半分ずらして並べた、波頭の弧。x は線の濃さ、y は弧の下の影の濃さ。
 * cell は PATTERN_PERIOD を割り切る長さ、share は弧を置く升目の割合
 */
vec2 crests(vec2 p, float cell, float share, float blur) {
  vec2 q = p / vec2(cell, cell * .5);
  int row = int(floor(q.y));
  q.x += .5 * float(row & 1) + time * .9 / cell;
  ivec2 id = ivec2(int(floor(q.x)), row) & ivec2(int(${PATTERN_PERIOD}. / cell) - 1, int(${PATTERN_PERIOD * 2}. / cell) - 1);
  float chance = hash2(id);
  if (chance > share) return vec2(0.);
  // 割合が高さで変わっても、弧が 1 本ずつ急に消えないように薄める
  float fading = 1. - smoothstep(share - .04, share, chance);
  vec2 c = vec2(fract(q.x) - .5, (fract(q.y) - .45) * .5);
  float ring = length(vec2(c.x, c.y * 1.7)) - (.28 + .14 * hash2(id.yx + 5));
  float arc = smoothstep(-.02, .03, c.y);
  float width = max(.022, blur);
  float line = (1. - smoothstep(width * .6, width * 1.4, abs(ring))) * arc;
  float shade = (1. - smoothstep(0., .11, abs(ring + .07))) * arc;
  return vec2(line, shade) * fading * (.65 + .35 * sin(time * .8 + chance * 40.)) * min(1., .03 / blur);
}
#endif

/**
 * 升目ごとに 1 つ、広がって消える輪を置く。cell は PATTERN_PERIOD を割り切る長さにする。
 * footprint は 1 画素が覆う長さ。分岐の中では微分が定まらないので、呼ぶ側で求める
 */
float ripples(vec2 p, float cell, float speed, float footprint) {
  float blur = footprint / cell;
  vec2 q = p / cell;
  ivec2 id = ivec2(floor(q)) & ivec2(int(${PATTERN_PERIOD}. / cell) - 1);
  float beat = time * speed + hash2(id);
  float phase = fract(beat);
  // 同じ場所に落ち続けると升目の並びが見えるので、輪ごとに場所と大きさを変える
  ivec2 drop = id + int(mod(floor(beat), 61.)) * ivec2(37, 17);
  vec2 c = fract(q) - .5 - (vec2(hash2(drop + 31), hash2(drop.yx + 57)) - .5) * .34;
#if STYLE == 1
  float r = max(abs(c.x), abs(c.y)) * .5 + (abs(c.x) + abs(c.y)) * .5;
#else
  float r = length(c);
#endif
  float width = max(STYLE == 2 ? .07 : .035, blur);
  float size = hash2(drop + 89);
  if (size < .3) return 0.;
  return (1. - smoothstep(0., width, abs(r - phase * (.1 + .22 * size)))) * (1. - phase) * min(1., .05 / blur);
}

/** 大きさの違う 2 層。片方は回して、升目の行と列がそろわないようにする。回すと升目は √5 分の 1 になる */
float raindrops(vec2 p, float cell, float other, float footprint) {
  return ripples(p, cell, 1.3, footprint) + ripples(mat2(2., 1., -1., 2.) * p, other * 2., 1.7, footprint * 2.236);
}

${SWELL_GLSL}
${REALISTIC_SEA_PARS}

#if STYLE == 2
/** size は面の模様の大きさ。長さ方向は 4 倍、幅は半分にして、横に引いた筆の跡にする */
float stroke(vec2 q, float size, float footprint) {
  // 穂先が割れたように、幅方向に揺らす
  float split = textureLod(detailMap, q / (size * 2.), 1.).b - .5;
  return textureLod(detailMap, q / vec2(size * 2., size * .5) + vec2(0., split * .06), log2(max(footprint * 512. / size, 1.))).g;
}

/**
 * 筆の跡。画面で横向きになるように、45 度ごとの 4 通りから視線に直交するものを混ぜる。
 * 整数の行列なので、原点が移っても模様は動かない
 */
float strokes(vec2 p, vec2 across, float dist, float footprint) {
  const mat2 turns[4] = mat2[4](mat2(1., 0., 0., 1.), mat2(1., -1., 1., 1.), mat2(0., -1., 1., 0.), mat2(-1., -1., 1., -1.));
  const vec2 along[4] = vec2[4](vec2(1., 0.), vec2(.7071, .7071), vec2(0., 1.), vec2(-.7071, .7071));
  // 手前の筆を細くすると、泳ぐ速さで流れたときに明滅して見える
  float level = log2(clamp(dist, 256., 4096.));
  float size = exp2(floor(level)) / 4.;
  float coarser = fract(level);
  float sum = 0., total = 0.;
  for (int i = 0; i < 4; i++) {
    float w = pow(abs(dot(along[i], across)), 16.);
    if (w < .02) continue;
    vec2 q = turns[i] * p;
    float hit = stroke(q, size, footprint);
    // 距離を打ち切った手前と奥では大きい段の割合が 0 なので、読まずに済ませる
    if (coarser > 0.) hit = mix(hit, stroke(q, size * 2., footprint), coarser);
    sum += w * hit;
    total += w;
  }
  return sum / total;
}
#endif

/** 夜光虫の青い光。surf は波打ち際の泡の濃さ */
vec3 seaLight(vec2 p, float surf, float dist, float footprint) {
  float wake = 0.;
  if (distance(vWorld.xz, seaGlowBounds.xy) < seaGlowBounds.z) {
    for (int i = 0; i < seaGlowCount; i++) {
      vec4 spot = seaGlow[i];
      vec2 d = (vWorld.xz - spot.xy) / spot.z;
      // 遠くの跡は地平線に強い筋になるので薄める
      wake += spot.w * exp(-dot(d, d) * 2.2) * (1. - smoothstep(400., 1600., dist));
    }
  }
  // 群れの跡が重なると模様のないべた塗りになるので、頭打ちにする
  wake = min(wake, 1.);
  float shore = surf * .55;
  float glow = min(wake + shore, 1.);
  if (glow < .004) return vec3(0.);
  // 粒の光は升目の中で明滅させる。遠くは粒が 1 画素より細かくなるので、ならす
  float cell = STYLE == 3 ? .5 : 1.;
  vec2 q = p / cell;
  ivec2 id = ivec2(floor(q)) & ivec2(int(${PATTERN_PERIOD}. / cell) - 1);
  float spark = step(STYLE == 3 ? .9 : .93, hash2(id)) * (.5 + .5 * sin(time * 3. + 40. * hash2(id.yx)));
  vec2 inCell = fract(q) - .5;
#if STYLE == 1
  spark *= step(abs(inCell.x) + abs(inCell.y), .42);
#else
  spark *= 1. - smoothstep(STYLE == 2 ? .1 : .25, .45, length(inCell));
#endif
  spark *= 1. - smoothstep(40., 260., dist);
#if STYLE == 3
  // 水の中から見上げると、粒が升目に並んだ丸い点に見える
  if (underwaterPixel(vWorld)) spark = 0.;
#endif
  vec2 at = p;
#if STYLE == 1
  // 模様の値を三角の面ごとにそろえる
  vec2 facetCell = floor(p / 4.);
  vec2 facetWithin = p / 4. - facetCell;
  at = (facetCell + (facetWithin.x + facetWithin.y < 1. ? 1. / 3. : 2. / 3.)) * 4.;
#endif
  // 跡の形そのままで塗ると一面の円盤になるので、模様の中ほどの値をたどる筋に集めて光らせる
  float swirl = textureLod(detailMap, (at + time * vec2(1.5, .8)) / 64., log2(max(footprint * 4., 1.))).g;
  float vein = 1. - min(abs(swirl - .5) * 3.5, 1.);
  float body = min(wake * wake + shore, 1.) * (.16 + .5 * smoothstep(.3, .75, swirl) + .9 * vein * vein);
#if STYLE == 0
  body = mix(body, floor(min(body, 1.) * 3. + .5) / 3., .3);
#endif
  vec3 color = vec3(.02, .42, .72) * body + vec3(.35, .95, 1.) * spark * min(glow * 2., 1.);
  return color * seaDarkness * (STYLE == 3 ? .9 : .8);
}

/**
 * 水中から見上げた海面。真上の円の中にだけ空が見え、その外は水の底を映す (スネルの窓)。
 * waves は写実の海面の傾きで、表から見るときと同じものを main で求めて渡す
 */
vec3 fromBelow(vec3 view, vec2 p, float dist, float footprint, vec2 waves) {
#if STYLE == 3
  vec2 slope = waves * 1.3;
  vec3 n = normalize(vec3(-slope.x, 1., -slope.y));
  float cosI = max(dot(view, n), 0.);
  // 水から空気へ抜ける角度は波長で少し違い、窓の縁に色が付く
  // 低い太陽の色が窓の縁で黄色く分かれすぎるので、差は小さくする
  vec3 eta = vec3(1.3322, 1.333, 1.3343);
  vec3 cosT = sqrt(max(1. - eta * eta * (1. - cosI * cosI), 0.));
  vec3 through = step(.0001, cosT) * (1. - (.02 + .98 * pow(1. - cosT, vec3(5.))));
  // 全反射した先は深い水。波の傾きで映る深さが変わり、まだらに明暗が付く
  vec3 down = reflect(view, -n);
  vec3 color = waterColor(down) * (.8 + clamp(dot(slope, vec2(1.1, .7)), -.3, .5));
  if (through.g > 0. || through.r > 0.) {
    vec3 out_ = refract(view, -n, 1.333);
    if (dot(out_, out_) < .5) out_ = vec3(view.x, 0., view.z);
    out_ = normalize(vec3(out_.x, max(out_.y, .01), out_.z));
    float cover = cloudCover(vWorld);
    float toward = max(dot(out_, sunDir), 0.);
    vec3 sky = skyColor(out_) * (1. - .35 * cover);
    sky += sunColor * (pow(toward, 700.) * 9. + pow(toward, 50.) * .35) * (1. - cover);
    // 波の面がレンズになる所は明るく、散らす所は暗い。向きの違う 2 つの傾きを掛けて、縞にならないようにする
    float facet = dot(slope, vec2(.8, .6)), across = dot(slope, vec2(-.6, .8));
    float gathered = smoothstep(.1, .24, facet) * smoothstep(0., .14, across);
    sky *= 1. + clamp(facet * 1.7, -.45, .5) + gathered * .9 * (1. - smoothstep(30., 120., dist));
    color = mix(color, sky, through);
  }
#else
  vec2 slope = ripple(p, 16., vec2(1.3, .9)) * .3 * exp(-dist / 120.) + ripple(p.yx, 64., vec2(-1.6, 1.2)) * .22 * exp(-dist / 600.);
#if STYLE == 1
  // 見る向きも面の中心のものにして、1 面を 1 色にする
  float tone;
  vec4 face = facets(p, dist, tone);
  slope = face.xy * .09 * exp(-dist / 500.);
  view = normalize(vec3(face.z - patternOffset.x, vWorld.y, face.w - patternOffset.y) - cameraPosition);
#endif
  vec3 n = normalize(vec3(-slope.x, 1., -slope.y));
  vec3 out_ = refract(view, -n, 1.333);
  vec3 mirrored = waterColor(reflect(view, -n)) * .85;
  vec3 color = mirrored;
  // 全反射する向きには空が映らない
  if (dot(out_, out_) >= .5) {
    float edge = smoothstep(.0, STYLE == 1 ? .6 : .35, out_.y);
    vec3 sky = skyColor(out_);
    float toward = max(dot(out_, sunDir), 0.);
    sky += sunColor * (pow(toward, 900.) * 9. + pow(toward, 60.) * .5) * (1. - cloudCover(vWorld));
    sky *= 1. - .35 * cloudCover(vWorld);
#if STYLE == 0 || STYLE == 2
    // 窓の縁に、明るい輪を描く
    sky += waterBright * waterLight() * (1. - smoothstep(.02, .12, abs(out_.y - .12))) * (STYLE == 0 ? .5 : .3);
#endif
    color = mix(mirrored, sky, edge);
  }
#endif
  if (rainRipple > 0. && dist < 220.) {
    float rings = raindrops(p, 4., 2., footprint);
    color += waterBright * waterLight() * min(rings, 1.) * rainRipple * (STYLE == 3 ? .35 : 1.) * (1. - smoothstep(100., 220., dist));
  }
  return color;
}

void main() {
  #include <logdepthbuf_fragment>
  vec3 toEye = cameraPosition - vWorld;
  float dist = length(toEye);
  vec3 V = toEye / dist;
  vec2 p = vWorld.xz + patternOffset;
  vec2 dpdx = dFdx(p), dpdy = dFdy(p);
  float footprint = max(fwidth(p.x), fwidth(p.y));
  vec3 bed = texture(heightMap, vec3((vTexel + .5) / ${SAMPLES}., float(vLayer))).rgb;
  float h = bed.r;

#if STYLE == 1
  // 1 面を 1 色にするので、位置で変わる量はすべて面の中心で求める
  float tone;
  vec4 face = facets(p, dist, tone);
  vec3 faceAt = vec3(face.zw - patternOffset, 0.).xzy;
  vec3 faceEye = cameraPosition - faceAt;
  dist = length(faceEye);
  V = faceEye / dist;
  // 遠くは面が画面の上で細い筋になるので、傾きと色の差を弱めて静める
  float calm = 1. - smoothstep(400., 2500., dist);
  vec2 slope = face.xy * mix(.012, .055, calm);
  vec3 n = normalize(vec3(-slope.x, 1., -slope.y));
  vec2 faceTexel = clamp(vTexel + (faceAt.xz - vWorld.xz) / vSpacing, 0., ${TEXELS}.);
  float faceHeight = textureLod(heightMap, vec3((faceTexel + .5) / ${SAMPLES}., float(vLayer)), 0.).r;
#elif STYLE == 3
  Sea sea;
  vec2 slope = realisticSlope(p, dist, footprint, sea);
  vec2 stirred;
  float froth, aerated;
  splashSea(vWorld.xz, footprint, dpdx, dpdy, sea.broad, stirred, froth, aerated);
  slope += stirred;
  vec3 n = normalize(vec3(-slope.x, 1., -slope.y));
#else
  vec2 slope = ripple(p, 256., vec2(2.4, 1.1)) * .16 * exp(-dist / 1500.) + ripple(p.yx, 1024., vec2(-2., 3.)) * .08;
  vec3 n = normalize(vec3(-slope.x, 1., -slope.y));
#endif
  if (underwaterPixel(vWorld)) {
    outColor = vec4(applyWater(fromBelow(-V, p, dist, footprint, slope) + (seaDarkness > 0. ? seaLight(p, 0., dist, footprint) * (STYLE == 3 ? .2 : .7) : vec3(0)), vWorld), 1);
    return;
  }
#if STYLE == 3
  vec3 swell_ = normalize(vec3(-sea.broad.x, 1., -sea.broad.y));
#elif STYLE != 1
  // 浅瀬の網目の座標は、細かい波を足す前の法線でずらす。足した後だと網目が千切れる
  vec3 swell_ = n;
  // カメラの近くが一色の面に見えないように、細かい波を足す
  float fine = exp(-dist / 160.);
  vec2 wavelet = vec2(0.);
  if (fine > .02) {
    // 繰り返しが十数 m ごとの列に並んで見えるので、ゆるい模様で座標を曲げる
    vec2 warp = textureLod(detailMap, mat2(2., 1., -1., 2.) * p / 1024., 0.).ba - .5;
    mat2 turn = mat2(1., 2., -2., 1.);
    vec2 bent = p + warp * 16. + vec2(.9, 1.6) * time;
    vec2 read = textureGrad(detailMap, mat2(1., 2., -2., 1.) * bent / 32., turn * dpdx / 32., turn * dpdy / 32.).ba;
    wavelet = (read - .5) * turn / sqrt(5.) * fine;
  }
  n = normalize(n - vec3(wavelet.x, 0., wavelet.y) * .45);
#else
  vec3 swell_ = n;
#endif

  // 水面より少し下のカメラでも、水面より上の画素には海面の表を描く
  if (cameraPosition.y < waterLevel) V.y = abs(V.y) + .03;

#if STYLE == 1
  float depth = clamp(-faceHeight / 130., 0., 1.);
#else
  float depth = clamp(-h / 130., 0., 1.);
#endif
  depth = 1. - exp(-depth * 4.);
#if STYLE == 3
  vec3 shallow = vec3(.035, .17, .19), deep = vec3(.004, .028, .055);
#elif STYLE == 0
  vec3 shallow = lin(vec3(.36, .82, .74)), deep = lin(vec3(.05, .34, .62));
#elif STYLE == 1
  vec3 shallow = lin(vec3(.10, .88, .74)), deep = lin(vec3(.0, .34, .68));
#else
  vec3 shallow = lin(vec3(.50, .82, .70)), deep = lin(vec3(.10, .26, .58));
#endif
#if STYLE == 0
  // 深さの色は 3 枚の色紙にする。境目は大きくうねらせる
  float banded = depth + .14 * (texture(detailMap, p / 2048.).g - .5);
  depth = smoothstep(.44, .46, banded) * .5 + smoothstep(.8, .82, banded) * .5;
#elif STYLE == 2
  // 深さの色を段にする
  float banded = depth + .12 * (texture(detailMap, p / 1024.).g - .5);
  depth = clamp(mix(floor(banded * 4.) / 4., banded, .6), 0., 1.);
#endif
#if STYLE == 1
  float cover = cloudCover(faceAt);
  depth = floor(depth * 4. + .5) / 4.;
#else
  float cover = cloudCover(vWorld);
#endif
  float lit = 1. - cover * cloudShadowFrame.w;
  // 映り込みは雲に隠れると消える。太陽が低いと影の位置が実際の雲からずれるので、影の濃さと一緒に弱める
  float unclouded = (1. - cover * min(cloudShadowFrame.w * 2., 1.)) * (1. - sunVeil);
  vec3 sunlight = sunColor * max(sunDir.y, .15) * .7 * lit + ambientColor * .8;
  vec3 color = mix(shallow, deep, depth) * sunlight;
#if STYLE == 1
  color *= 1. + (tone - .5) * .2 * calm;
#elif STYLE == 2
  // 面の中で、群青からビリジアンと紫へゆっくり色が移る。手前は群青にまとめる
  float violet = texture(detailMap, p / 8192.).g, green = texture(detailMap, mat2(1., 1., -1., 1.) * p / 8192.).r;
  float away = smoothstep(60., 900., dist);
  color = mix(color, lin(vec3(.34, .28, .64)) * sunlight, smoothstep(.3, .85, violet) * (.2 + .45 * away));
  color = mix(color, lin(vec3(.06, .50, .50)) * sunlight, smoothstep(.3, .85, green) * (.1 + .6 * away));
  color = mix(color, lin(vec3(.07, .17, .50)) * sunlight, (1. - away) * .5 * depth);
#endif

  // 浅瀬は底の砂が透けて、光の網目が揺れる
#if STYLE == 1
  float shoal = exp(min(faceHeight, 0.) / 6.) * (1. - smoothstep(600., 1400., dist));
  if (shoal > .02) color = mix(color, lin(vec3(.60, .94, .72)) * sunlight, floor(shoal * 3. + .5) / 3. * .7);
#else
  float shoal = exp(min(h, 0.) / 6.) * (1. - smoothstep(600., 1400., dist));
  if (shoal > .02) {
#if STYLE == 0
    // 細かい網目は色を段にすると、まだらに割れる
    float web = 0.;
#else
    vec2 q = p + swell_.xz * 14. - sunDir.xz * h / max(sunDir.y, .35);
    // 太陽が低いほど網目は薄く、線は太くぼやける。場所ごとのぼやけ方の差で、線の太さにむらを付ける
    float high = smoothstep(.15, .9, sunDir.y);
    float uneven = sin(dot(q, vec2(197., 83.)) * ${(Math.PI * 2) / PATTERN_PERIOD}) * sin(dot(q, vec2(-71., 233.)) * ${(Math.PI * 2) / PATTERN_PERIOD});
    float spread = log2(max(footprint * 16., 1.)) + max(.8 + 1.7 * (1. - high) + uneven * 1.3, 0.);
    float a = textureLod(causticMap, q / 16. + vec2(.019, .027) * time, spread).r;
    float b = textureLod(causticMap, mat2(2., 1., -1., 2.) * q / 64. - vec2(.023, .014) * time, spread).r;
    float web = (min(a, b) * 1.6 + a * b * .9) * high * 1.1 * lit * (1. - sunVeil);
#endif
#if STYLE == 3
    vec3 sand = vec3(.12, .23, .18);
#else
    vec3 sand = lin(vec3(.66, .90, .76));
#endif
    color = mix(color, sand * sunlight + sunColor * web * (STYLE == 3 ? .16 : .34), shoal * .68);
  }
#endif

#if STYLE == 0
  // 波の明るい面と暗い面を、塗り分けた筆の線にする
  float crest = dot(wavelet, vec2(.6, .8));
  color *= 1. + smoothstep(.04, .1, crest) * .24 - smoothstep(.03, .12, -crest) * .14;
#elif STYLE == 2
  float crest = dot(wavelet, vec2(.6, .8));
  color *= 1. + smoothstep(.02, .16, crest) * .22 - (smoothstep(.01, .05, -crest) - smoothstep(.05, .14, -crest) * .5) * .2;
#endif

  // 雲の影の中は、空の色だけが届くので冷たくする
  color *= mix(vec3(1.), vec3(.7, .86, 1.05), cover * cloudShadowFrame.w);

#if STYLE == 3
  // 高さだけが残る距離では陰影が無く、青緑の丸いむらになるので、傾きと一緒に消す
  float relief = vWorld.y * (1. - smoothstep(50., 200., dist));
  color = realisticSurface(color, n, V, slope, sea, p, footprint, relief, lit, unclouded);
  // オーロラは、平らな海の映り込みとして重ねる
  vec3 R = reflect(-V, n);
  float fresnel = .02 + .98 * pow(1. - max(dot(n, V), 0.), 5.);
#else
  vec3 R = reflect(-V, n);
  R.y = abs(R.y);
  float fresnel = min(.02 + .98 * pow(1. - max(dot(n, V), 0.), 5.), STYLE == 2 ? .35 : .5);
#if STYLE == 1
  // 段に丸めると、波が動くたびに面の色が一度に切り替わって瞬くので、丸めない
  fresnel = min(fresnel, .375);
#endif
#if STYLE == 0
  // 映り込みは、遠くほど明るい帯を 3 段重ねる
  float grazing = 1. - max(V.y, 0.) + (texture(detailMap, p / 2048.).g - .5) * .05;
  float mirror = smoothstep(.79, .8, grazing) * .14 + smoothstep(.91, .915, grazing) * .16 + smoothstep(.972, .975, grazing) * .2;
  color = mix(color, skyColor(vec3(R.x, .3, R.z)), mirror * (1. - .5 * smoothstep(60., 350., cameraPosition.y)));
  // 高い所からは、弧を減らして大きくし、潮の色の面を見せる
  float aloft = smoothstep(60., 350., cameraPosition.y);
  vec2 drift = p + 600. * (texture(detailMap, p / 8192.).ba - .5);
  // 細かい所を落とした段を読んで、ちぎった紙のような大きな形にする
  float current = textureLod(detailMap, mat2(1., 1., -1., 1.) * drift / 8192., 3.).r;
  float blurred = clamp(fwidth(current), 1e-4, .02);
  float warm = smoothstep(.56 - blurred, .56 + blurred, current), cold = 1. - smoothstep(.43 - blurred, .43 + blurred, current);
  color = mix(color, lin(vec3(.30, .74, .72)) * sunlight, warm * aloft * .75);
  color = mix(color, lin(vec3(.10, .25, .56)) * sunlight, cold * aloft * .75);
  float rim = max(1. - smoothstep(0., .006, abs(current - .56)), 1. - smoothstep(0., .006, abs(current - .43)));
  color = mix(color, color * 1.5 + .03, rim * aloft * .7);
  // 遠いほど大きい弧にして、画面上の大きさを保つ
  // 高さの分も段に足して、下の混ぜ合わせで連続に入れ替える
  float octave = max(log2(dist / 160.), 0.) + aloft;
  float cell = 32. * exp2(min(floor(octave), 5.));
  float share = mix(.22, .12, aloft);
  vec2 near = crests(p, cell, share, footprint / cell);
  float coarser = smoothstep(.7, 1., fract(octave));
  vec2 farther = coarser > 0. ? crests(p, cell * 2., share, footprint / (cell * 2.)) : vec2(0.);
  vec2 wave = mix(near, farther, coarser) * (1. - smoothstep(2500., 5000., dist));
  color *= 1. - wave.y * .28;
  color = mix(color, (sunColor * .7 * lit + ambientColor) * vec3(.9, .95, .92), wave.x * .85);
  // 夜は、月の下に黄色い短い線を並べて、月明かりの道にする
  // 日の出と日没は太陽の光が差しているので、月の色のときだけ描く
  float moonlit = seaDarkness * smoothstep(0., .1, sunColor.b - sunColor.r);
  if (moonlit > 0.) {
    vec2 toward = normalize(sunDir.xz + 1e-5);
    float aside = abs(dot(-V.xz, vec2(-toward.y, toward.x))) / max(length(V.xz), 1e-4);
    float path = (1. - smoothstep(.03, .2, aside)) * step(0., dot(-V.xz, toward));
    if (path > 0.) {
      vec2 q = p / vec2(32., 16.);
      ivec2 id = ivec2(floor(q)) & ivec2(${PATTERN_PERIOD / 32 - 1}, ${PATTERN_PERIOD / 16 - 1});
      vec2 c = fract(q) - .5;
      float dash = step(hash2(id), .5) * (1. - smoothstep(.3, .42, length(c * vec2(1., 3.6))));
      color = mix(color, vec3(.95, .8, .42) * .55, dash * path * moonlit * (1. - smoothstep(1200., 3500., dist)) * (1. - sunVeil));
    }
  }
#else
  color = mix(color, skyColor(R), fresnel);
#endif
#if STYLE == 2
  float brush = strokes(p, normalize(vec2(-V.z, V.x) + 1e-5), dist, footprint);
  float fading = 1. - smoothstep(2500., 9000., dist);
  // 上から重ねた大きな筆。縁がくっきり残る
  // strokes は距離を 256〜4096 に打ち切るので、どちらの距離も同じ側に外れる所では brush と同じ値になる
  float broad = dist * 6. <= 256. || dist >= 4096. ? brush : strokes(p, normalize(vec2(-V.z, V.x) + 1e-5), dist * 6., footprint);
  color *= 1. - smoothstep(.55, .59, broad) * .2 * fading;
  fading *= .45 + .55 * smoothstep(30., 250., dist);
  color *= 1. - smoothstep(.52, .7, brush) * .3 * fading;
  color = mix(color, vec3(.9) * (sunColor * .8 * lit + ambientColor), smoothstep(.33, .2, brush) * .5 * fading);
#endif
  float highlight = max(dot(n, normalize(V + sunDir)), 0.);
  // 月の光は弱いので、色はそのままに明るさをそろえて帯が見えるようにする
  vec3 glint = sunColor / max(max(sunColor.r, max(sunColor.g, sunColor.b)), .35);
#if STYLE == 1
  // 面の傾きで照り返すと三角の並びが梯子の形に光るので、道に入る面を丸ごと明るくする
  float road = smoothstep(.975, .999, normalize(V + sunDir).y);
  color += glint * road * .2 * unclouded;
#else
  color += glint * smoothstep(.997, .999, highlight) * .35 * unclouded;
#endif
#endif

  if (auroraShine.z > 0.) {
    vec2 heading = normalize(R.xz + 1e-5);
    float facing = smoothstep(.1, .95, dot(heading, auroraShine.xy));
    float side = dot(heading, vec2(-auroraShine.y, auroraShine.x));
    float streak = .6 + .4 * sin(side * 23. + sin(side * 7. + time * .35) * 2.);
    color += vec3(.02, .19, .13) * facing * streak * auroraShine.z * (.12 + fresnel * .6);
  }
  if (rainRipple > 0. && dist < 420.) {
    float rings = raindrops(p, STYLE == 3 ? 2. : 8., STYLE == 3 ? 1. : 8., footprint);
    vec3 splash = (sunColor * .5 + ambientColor) * (STYLE == 3 ? .5 : .9);
    color = mix(color, splash, min(rings, 1.) * rainRipple * .65 * (1. - smoothstep(220., 420., dist)));
  }

  // 波打ち際の泡。遠浅でも幅が広がらないように、深さを海底の傾きで割って岸までの距離にする
  float incline = length(bed.gb) / sqrt(max(1. - dot(bed.gb, bed.gb), .1));
  float offshore = -h / max(incline, .04);
#if STYLE == 1
  // 泡は、三角の升目ごとに寄せ引きする角ばった白い帯
  vec2 cell = floor(p / 8.), within = p / 8. - cell;
  vec4 foamNoise = textureLod(detailMap, (cell + (within.x + within.y < 1. ? 1. / 3. : 2. / 3.)) * 8. / 256., 0.);
  float edge = offshore + 7. * sin(time + foamNoise.r * 14.) * foamNoise.g;
  float surf = (1. - smoothstep(9. - fwidth(offshore), 9. + fwidth(offshore), edge)) * (1. - smoothstep(2000., 6000., dist));
#else
  vec4 foamNoise = texture(detailMap, p / 256.);
  float surf = 1. - smoothstep(4., 14., offshore + 7. * sin(time + foamNoise.r * 14.) * foamNoise.g);
  surf *= 1. - smoothstep(2000., 6000., dist);
  // 岸へ寄せる、切れ切れの泡の線
  if (offshore < 37. && dist < 900.) {
    float lace = textureLod(detailMap, (p + time * vec2(.8, .4)) / 32., log2(max(footprint * 8., 1.))).g;
    float phase = fract(time * .09 + foamNoise.r * .6);
    float line = (1. - smoothstep(0., 2.2, abs(offshore - 30. * (1. - phase) - 4.))) * smoothstep(.4, .6, lace) * phase * (1. - smoothstep(.85, 1., phase));
    float near = 1. - smoothstep(400., 900., dist);
    surf = max(surf * mix(1., .6 + .8 * smoothstep(.3, .7, lace), near), line * .75 * near);
    surf = min(surf, 1.);
  }
#endif
#if STYLE == 3
  color = whitecaps(color, p, sea.crest, footprint, sunColor * .7 * lit + ambientColor);
  color = mix(color, vec3(.7) * (sunColor * .7 * lit + ambientColor), surf * .6);
  color = splashColor(color, froth, aerated, sunColor * .7 * lit + ambientColor);
#elif STYLE == 0
  // 原点が移っても飛ばないように、PATTERN_PERIOD でちょうど整数回くり返す
  float scallop = abs(sin((p.x + p.y) * (6.283185307 * 274. / ${PATTERN_PERIOD}.) + foamNoise.r * 6.))
    + abs(sin((p.x - p.y) * (6.283185307 * 170. / ${PATTERN_PERIOD}.)));
  float reach = 7. + 2.5 * scallop;
  float froth = 1. - smoothstep(reach - .7, reach + .7, offshore + 2. * sin(time + foamNoise.g * 9.));
  froth *= 1. - smoothstep(1500., 4000., dist);
  color = mix(color, vec3(.95, .93, .86) * (sunColor * .8 * lit + ambientColor), max(froth, smoothstep(.45, .55, surf) * .6));
#else
  color = mix(color, vec3(.95) * (sunColor * .9 * lit + ambientColor), surf * (STYLE == 1 ? .6 : .85));
#endif

  if (seaDarkness > 0.) color += seaLight(p, surf, dist, footprint);

#if STYLE == 1
  // もやの濃さも面ごとに決めて、段の境目が面を横切らないようにする
  vec3 shaded = applyFog(color, vWorld, faceAt);
#else
  vec3 shaded = applyFog(color, vWorld);
#endif
  // 音の波には、波紋と、海底の等高線が浮かぶ
  if (echoAim.w > 0.) {
    float ripple = length(vWorld - echoWave.xyz) / 60.;
    float contour = h / 30.;
    float line = max(
      1. - smoothstep(0., 1.6, abs(fract(ripple + .5) - .5) / max(fwidth(ripple), 1e-4)),
      1. - smoothstep(0., 1.6, abs(fract(contour + .5) - .5) / max(fwidth(contour), 1e-4)));
    shaded += ECHO_COLOR * echoBand(vWorld) * (.14 + .8 * line);
  }
  outColor = vec4(shaded, 1);
}`;

/** 海面。海があるチャンクの上にだけ、高さの層を共有して張る。裏側も描く */
export function createSea(
  source: TerrainSource,
  origin: { x: number; z: number },
  uniforms: TerrainUniforms,
  style: StyleId,
  realistic?: RealisticSea,
) {
  const wavePhases = { value: WAVES.map(() => 0) };
  const group = new THREE.Group();
  /** うねりの届く所は、波の形が出るように格子を細かくする */
  const swelling = (chunk: DrawChunk, camera: THREE.Camera) => {
    if (!realistic || chunk.level > 0) return false;
    const { x, z } = chunkOffset(chunk, origin);
    const size = chunkSize(chunk.level);
    const beside = (at: number, from: number) => Math.max(from - at, 0, at - from - size);
    return Math.hypot(beside(camera.position.x, x), camera.position.y, beside(camera.position.z, z)) < SWELL_REACH;
  };
  const grids: [number, (chunk: DrawChunk, camera: THREE.Camera) => boolean][] = [
    [TEXELS / 2, (chunk, camera) => chunk.level < 2 && !swelling(chunk, camera)],
    [TEXELS / 8, (chunk) => chunk.level >= 2],
  ];
  if (realistic) grids.push([TEXELS * 2, swelling]);
  for (const [cells, matches] of grids) {
    const material = shader({
      defines: styleDefines(style),
      uniforms: { ...uniforms, ...realistic?.uniforms, wavePhases },
      vertexShader,
      fragmentShader,
      side: THREE.DoubleSide,
    });
    const mesh = createBatch(
      source,
      origin,
      chunkGrid(cells, false),
      material,
      () => (realistic ? [-2, 2] : [-1, 1]),
      (chunk, camera) => matches(chunk, camera) && chunk.minHeight < 1,
    );
    // 先に描いて、水に隠れる海底の塗りを深度テストで省く
    mesh.renderOrder = -0.5;
    const cull = mesh.onBeforeRender;
    mesh.onBeforeRender = (...args) => {
      WAVES.forEach(({ speed }, i) => (wavePhases.value[i] = wavePhase(speed, uniforms.time.value)));
      cull(...args);
    };
    group.add(mesh);
  }
  return group;
}
