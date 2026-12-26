import * as THREE from 'three';
import { PATTERN_PERIOD, WAVES, wavePhase } from '../sim/terrainWaves';
import { chunkSize, SAMPLES, TEXELS } from '../sim/terrainChunk';
import { COMMON } from './glsl';
import { REALISTIC_SEA_PARS, SWELL_GLSL, SWELL_REACH, type RealisticSea } from './realisticSea';
import { SEA_GLOW_SPOTS, shader } from './material';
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
out vec4 outColor;

// テクスチャの繰り返しの幅が PATTERN_PERIOD を割り切れば、原点の移動で模様は動かない
vec2 ripple(vec2 p, float period, vec2 speed) {
  return texture(detailMap, (p + speed * time) / period).ba - .5;
}

/**
 * ripple を、タイルの繰り返しが軸に沿わない向きにずらして読む。軸に沿うと、遠くへ収束する筋に見える。
 * 整数の行列なので、原点が移っても模様は動かない
 */
vec2 turned(vec2 p, float period, vec2 speed, mat2 turn) {
  vec2 q = turn * (p + speed * time) / (2. * period);
  return (texture(detailMap, q).ba - .5) * turn / sqrt(5.);
}

#if STYLE == 1
float bob(ivec2 id, int columns) {
  ivec2 key = id & (columns - 1);
  return sin(hash2(key) * 6.283 + time * (.7 + .8 * hash2(key.yx + 17)));
}

/**
 * 頂点が上下する三角形の網の、1 枚の面の傾き。1 段ごとに半分ずらして並べる。
 * 隣の面と頂点を共有するので、升目ではなく波打つ面に見える。size は PATTERN_PERIOD を偶数回で割り切る長さにする
 */
vec2 facet(vec2 p, float size) {
  int columns = int(${PATTERN_PERIOD}. / size + .5);
  vec2 q = p / size;
  int row = int(floor(q.y));
  float shift = .5 * float(row & 1);
  float y = fract(q.y), x = fract(q.x - shift);
  int i = int(floor(q.x - shift));
  ivec2 bottom = ivec2(i, row), top = ivec2(i + (row & 1), row + 1);
  if (x >= y * .5 && x <= 1. - y * .5) {
    float left = bob(bottom, columns), right = bob(bottom + ivec2(1, 0), columns);
    return vec2(right - left, bob(top, columns) - (left + right) * .5);
  }
  // 下向きの三角形は、上の段の 2 頂点と下の段の 1 頂点
  int side = x < .5 ? 0 : 1;
  float left = bob(top + ivec2(side - 1, 0), columns), right = bob(top + ivec2(side, 0), columns);
  return vec2(right - left, (left + right) * .5 - bob(bottom + ivec2(side, 0), columns));
}

/** 遠いほど大きい面にして、1 枚の見かけの大きさを保つ */
vec2 facets(vec2 p, float dist) {
  float level = max(log2(dist / 220.), 0.);
  float size = 16. * exp2(floor(level));
  float next = smoothstep(.75, 1., fract(level));
  vec2 slope = facet(p, size);
  return next > 0. ? mix(slope, facet(p, size * 2.), next) : slope;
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
  float h = hash2(id);
  float phase = fract(time * speed + h);
  vec2 c = fract(q) - .5 - (vec2(hash2(id + 31), hash2(id.yx + 57)) - .5) * .2;
#if STYLE == 1
  float r = max(abs(c.x), abs(c.y)) * .5 + (abs(c.x) + abs(c.y)) * .5;
#else
  float r = length(c);
#endif
  float width = max(STYLE == 2 ? .07 : .035, blur);
  float size = hash2(id + 89);
  if (size < .3) return 0.;
  return (1. - smoothstep(0., width, abs(r - phase * (.12 + .26 * size)))) * (1. - phase) * min(1., .05 / blur);
}

${SWELL_GLSL}
${REALISTIC_SEA_PARS}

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

/** 水中から見上げた海面。真上の円の中にだけ空が見え、その外は水の底を映す (スネルの窓) */
vec3 fromBelow(vec3 view, vec2 p, float dist, float footprint) {
  vec2 slope = ripple(p, 16., vec2(1.3, .9)) * .3 * exp(-dist / 120.) + ripple(p.yx, 64., vec2(-1.6, 1.2)) * .22 * exp(-dist / 600.);
#if STYLE == 1
  slope = facets(p, dist) * .03 * exp(-dist / 500.);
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
  if (rainRipple > 0. && dist < 220.) {
    float rings = ripples(p, 4., 1.3, footprint) + ripples(p + 3.7, 2., 1.7, footprint);
    color += waterBright * waterLight() * min(rings, 1.) * rainRipple * (1. - smoothstep(100., 220., dist));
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
  vec2 slope = facets(p, dist) * .055 * exp(-dist / 4000.);
  vec3 n = normalize(vec3(-slope.x, 1., -slope.y));
#elif STYLE == 3
  Sea sea;
  vec2 slope = realisticSlope(p, dist, footprint, sea);
  vec3 n = normalize(vec3(-slope.x, 1., -slope.y));
#else
  vec2 slope = ripple(p, 256., vec2(2.4, 1.1)) * .16 * exp(-dist / 1500.) + ripple(p.yx, 1024., vec2(-2., 3.)) * .08;
  vec3 n = normalize(vec3(-slope.x, 1., -slope.y));
#endif
  if (underwaterPixel(vWorld)) {
    outColor = vec4(applyWater(fromBelow(-V, p, dist, footprint) + (seaDarkness > 0. ? seaLight(p, 0., dist, footprint) * .7 : vec3(0)), vWorld), 1);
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

  float depth = clamp(-h / 130., 0., 1.);
  depth = 1. - exp(-depth * 4.);
#if STYLE == 3
  vec3 shallow = vec3(.035, .17, .19), deep = vec3(.004, .028, .055);
#elif STYLE == 0
  vec3 shallow = lin(vec3(.45, .88, .84)), deep = lin(vec3(.10, .46, .70));
#elif STYLE == 1
  vec3 shallow = lin(vec3(.50, .86, .80)), deep = lin(vec3(.18, .55, .70));
#else
  vec3 shallow = lin(vec3(.70, .90, .85)), deep = lin(vec3(.36, .62, .74));
#endif
#if STYLE == 0 || STYLE == 2
  // 深さの色を段にする
  float banded = depth + .12 * (texture(detailMap, p / 1024.).g - .5);
  depth = clamp(mix(floor(banded * 4.) / 4., banded, STYLE == 0 ? .45 : .6), 0., 1.);
#endif
  float cover = cloudCover(vWorld);
  float lit = 1. - cover * cloudShadowFrame.w;
  // 映り込みは雲に隠れると消える。太陽が低いと影の位置が実際の雲からずれるので、影の濃さと一緒に弱める
  float unclouded = (1. - cover * min(cloudShadowFrame.w * 2., 1.)) * (1. - sunVeil);
#if STYLE == 0
  // 筆の跡。軸に沿わない向きに、曲がった色むらを重ねる
  vec2 bent = p + 40. * (texture(detailMap, p / 256.).ba - .5);
  float stroke = texture(detailMap, mat2(2., 1., -1., 2.) * bent / vec2(512., 128.)).g;
  float wide = texture(detailMap, mat2(2., -1., 1., 2.) * bent / vec2(1024., 512.)).r;
#elif STYLE == 2
  // 絵の具が溜まった濃い所と、紙の目に残る粒
  float wash = texture(detailMap, p / 512.).g + .35 * (texture(detailMap, p / 64.).r - .5);
  float grain = texture(detailMap, mat2(2., 1., -1., 2.) * p / 64.).r;
#endif
  vec3 sunlight = sunColor * max(sunDir.y, .15) * .7 * lit + ambientColor * .8;
  vec3 color = mix(shallow, deep, depth) * sunlight;
#if STYLE == 0
  float painted = 1. - smoothstep(600., 2500., dist);
  color *= 1. + (smoothstep(.56, .62, stroke) * .1 - smoothstep(.56, .62, wide) * .07) * painted;
#elif STYLE == 2
  float pooled = 1. - smoothstep(0., .04, abs(wash - .52));
  color *= 1. + ((smoothstep(.48, .56, wash) - .5) * .1 - pooled * .09) * (1. - smoothstep(1500., 6000., dist))
    + (grain - .5) * .12 * (1. - smoothstep(100., 500., dist));
#endif

  // 浅瀬は底の砂が透けて、光の網目が揺れる
  float shoal = exp(min(h, 0.) / 6.) * (1. - smoothstep(600., 1400., dist));
  if (shoal > .02) {
    vec2 q = p + swell_.xz * 14. - sunDir.xz * h / max(sunDir.y, .35);
    // 太陽が低いほど網目は薄く、線は太くぼやける。場所ごとのぼやけ方の差で、線の太さにむらを付ける
    float high = smoothstep(.15, .9, sunDir.y);
    float uneven = sin(dot(q, vec2(197., 83.)) * ${(Math.PI * 2) / PATTERN_PERIOD}) * sin(dot(q, vec2(-71., 233.)) * ${(Math.PI * 2) / PATTERN_PERIOD});
    float spread = log2(max(footprint * 16., 1.)) + max(.8 + 1.7 * (1. - high) + uneven * 1.3, 0.);
    float a = textureLod(causticMap, q / 16. + vec2(.019, .027) * time, spread).r;
    float b = textureLod(causticMap, mat2(2., 1., -1., 2.) * q / 64. - vec2(.023, .014) * time, spread).r;
    float web = (min(a, b) * 1.6 + a * b * .9) * high * 1.1 * lit * (1. - sunVeil);
#if STYLE == 3
    vec3 sand = vec3(.12, .23, .18);
#else
    vec3 sand = lin(vec3(.66, .90, .76));
#endif
    color = mix(color, sand * sunlight + sunColor * web * (STYLE == 3 ? .16 : .34), shoal * .68);
  }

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
  color = realisticSurface(color, n, V, slope, sea, p, footprint, vWorld.y, lit, unclouded);
  // オーロラは、平らな海の映り込みとして重ねる
  vec3 R = reflect(-V, n);
  float fresnel = .02 + .98 * pow(1. - max(dot(n, V), 0.), 5.);
#else
  vec3 R = reflect(-V, n);
  R.y = abs(R.y);
  float fresnel = min(.02 + .98 * pow(1. - max(dot(n, V), 0.), 5.), .5);
  color = mix(color, skyColor(R), fresnel);
  float highlight = max(dot(n, normalize(V + sunDir)), 0.);
  // 月の光は弱いので、色はそのままに明るさをそろえて帯が見えるようにする
  vec3 glint = sunColor / max(max(sunColor.r, max(sunColor.g, sunColor.b)), .35);
#if STYLE == 1
  // 面の傾きで照り返すと、三角の並びが梯子の形に光る。平らな海の照り返す道の中に、小さなひし形の粒を散らす
  float road = smoothstep(.975, .999, normalize(V + sunDir).y);
  vec2 diamond = vec2(p.x + p.y, p.x - p.y) / 4.;
  float twinkle = hash2(ivec2(floor(diamond)) & ivec2(${PATTERN_PERIOD / 4 - 1}));
  float spot = step(.55, fract(twinkle * 7. + time * (.25 + twinkle * .35))) * step(max(abs(fract(diamond).x - .3 - .4 * fract(twinkle * 13.)), abs(fract(diamond).y - .3 - .4 * fract(twinkle * 29.))), .28);
  // 粒が画素より細かくなると明滅がちらつくので、ならした明るさに寄せる
  float grainy = (1. - smoothstep(200., 900., dist)) * (1. - smoothstep(.8, 2.5, footprint));
  color += glint * road * mix(.16, .05 + spot * .6, grainy) * unclouded;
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
    float rings = ripples(p, STYLE == 3 ? 2. : 8., 1.3, footprint) + ripples(p + 3.7, STYLE == 3 ? 1. : 8., 1.7, footprint);
    vec3 splash = (sunColor * .5 + ambientColor) * (STYLE == 3 ? .5 : .9);
    color = mix(color, splash, min(rings, 1.) * rainRipple * .65 * (1. - smoothstep(220., 420., dist)));
  }

  // 波打ち際の泡。遠浅でも幅が広がらないように、深さを海底の傾きで割って岸までの距離にする
  float incline = length(bed.gb) / sqrt(max(1. - dot(bed.gb, bed.gb), .1));
  float offshore = -h / max(incline, .04);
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
#if STYLE == 3
  color = whitecaps(color, p, sea.crest, footprint, sunColor * .7 * lit + ambientColor);
  color = mix(color, vec3(.7) * (sunColor * .7 * lit + ambientColor), surf * .6);
#else
  color = mix(color, vec3(.95) * (sunColor * .9 * lit + ambientColor), surf * (STYLE == 1 ? .6 : .85));
#endif

  if (seaDarkness > 0.) color += seaLight(p, surf, dist, footprint);

  vec3 shaded = applyFog(color, vWorld);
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
      () => [-1, 1],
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
