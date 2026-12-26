import * as THREE from 'three';
import { PATTERN_PERIOD, WAVES, wavePhase } from '../sim/terrainWaves';
import { SAMPLES, TEXELS } from '../sim/terrainChunk';
import { COMMON } from './glsl';
import { SEA_GLOW_SPOTS, shader } from './material';
import { styleDefines, type StyleId } from './style';
import { CHUNK_VERTEX, chunkGrid, createBatch, type TerrainUniforms } from './terrainBatch';
import type { TerrainSource } from './terrainSource';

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

// テクスチャの繰り返しの幅が PATTERN_PERIOD を割り切れば、原点の移動で模様は動かない
vec2 ripple(vec2 p, float period, vec2 speed) {
  return texture(detailMap, (p + speed * time) / period).ba - .5;
}

#if STYLE == 3
/**
 * ripple を、タイルの繰り返しが軸に沿わない向きにずらして読む。軸に沿うと、遠くへ収束する筋に見える。
 * 整数の行列なので、原点が移っても模様は動かない
 */
vec2 turned(vec2 p, float period, vec2 speed, mat2 turn) {
  vec2 q = turn * (p + speed * time) / (2. * period);
  return (texture(detailMap, q).ba - .5) * turn / sqrt(5.);
}
#endif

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

/** 夜光虫の青い光。surf は波打ち際の泡の濃さ */
vec3 seaLight(vec2 p, float surf, float dist) {
  float glow = surf * .55;
  if (distance(vWorld.xz, seaGlowBounds.xy) < seaGlowBounds.z) {
    for (int i = 0; i < seaGlowCount; i++) {
      vec4 spot = seaGlow[i];
      vec2 d = (vWorld.xz - spot.xy) / spot.z;
      // 遠くの跡は地平線に強い筋になるので薄める
      glow += spot.w * exp(-dot(d, d) * 2.2) * (1. - smoothstep(400., 1600., dist));
    }
  }
  // 群れの跡が重なると模様のないべた塗りになるので、頭打ちにする
  glow = min(glow, 1.);
  if (glow < .004) return vec3(0.);
  // 粒の光は升目の中で明滅させる。遠くは粒が 1 画素より細かくなるので、ならす
  float cell = STYLE == 3 ? .5 : STYLE == 1 ? 2. : 1.;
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
  float swirl = texture(detailMap, (p + time * vec2(1.5, .8)) / 64.).g;
  float body = glow * (.45 + 1.1 * swirl);
#if STYLE == 0
  body = mix(body, floor(min(body, 1.) * 3. + .5) / 3., .5);
#elif STYLE == 1
  body = floor(min(body, 1.) * 4. + .5) / 4.;
#endif
  vec3 color = vec3(.02, .42, .72) * body + vec3(.35, .95, 1.) * spark * min(glow * 2., 1.);
  return color * seaDarkness * (STYLE == 3 ? .9 : .8);
}

/** 水中から見上げた海面。真上の円の中にだけ空が見え、その外は水の底を映す (スネルの窓) */
vec3 fromBelow(vec3 view, vec2 p, float dist, float footprint) {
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
  vec2 slope = turned(p, 32., vec2(1.6, .7), mat2(2., 1., -1., 2.)) * .22 * exp(-dist / 500.)
    + turned(p, 128., vec2(-1.2, 2.3), mat2(2., -1., 1., 2.)) * .3 * exp(-dist / 2500.)
    + turned(p, 1024., vec2(2., -1.), mat2(1., 2., -2., 1.)) * .12;
  vec3 n = normalize(vec3(-slope.x, 1., -slope.y));
#else
  vec2 slope = ripple(p, 256., vec2(2.4, 1.1)) * .16 * exp(-dist / 1500.) + ripple(p.yx, 1024., vec2(-2., 3.)) * .08;
  vec3 n = normalize(vec3(-slope.x, 1., -slope.y));
#endif

  if (underwaterPixel(vWorld)) {
    outColor = vec4(applyWater(fromBelow(-V, p, dist, footprint) + (seaDarkness > 0. ? seaLight(p, 0., dist) * .7 : vec3(0)), vWorld), 1);
    return;
  }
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
  vec3 shallow = lin(vec3(.45, .88, .84)), deep = lin(vec3(.10, .46, .70));
#elif STYLE == 1
  vec3 shallow = lin(vec3(.10, .88, .74)), deep = lin(vec3(.0, .34, .68));
#else
  vec3 shallow = lin(vec3(.70, .90, .85)), deep = lin(vec3(.36, .62, .74));
#endif
#if STYLE == 0 || STYLE == 2
  // 深さの色を段にする
  float banded = depth + .12 * (texture(detailMap, p / 1024.).g - .5);
  depth = clamp(mix(floor(banded * 4.) / 4., banded, STYLE == 0 ? .45 : .6), 0., 1.);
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
#if STYLE == 1
  color *= 1. + (tone - .5) * .2 * calm;
#endif
#if STYLE == 0
  float painted = 1. - smoothstep(600., 2500., dist);
  color *= 1. + (smoothstep(.56, .62, stroke) * .1 - smoothstep(.56, .62, wide) * .07) * painted;
#elif STYLE == 2
  float pooled = 1. - smoothstep(0., .04, abs(wash - .52));
  color *= 1. + ((smoothstep(.48, .56, wash) - .5) * .1 - pooled * .09) * (1. - smoothstep(1500., 6000., dist))
    + (grain - .5) * .12 * (1. - smoothstep(100., 500., dist));
#endif

  // 浅瀬は底の砂が透けて、光の網目が揺れる
#if STYLE == 1
  float shoal = exp(min(faceHeight, 0.) / 6.) * (1. - smoothstep(600., 1400., dist));
  if (shoal > .02) color = mix(color, lin(vec3(.60, .94, .72)) * sunlight, floor(shoal * 3. + .5) / 3. * .7);
#else
  float shoal = exp(min(h, 0.) / 6.) * (1. - smoothstep(600., 1400., dist));
  if (shoal > .02) {
    vec2 q = p + n.xz * 14. - sunDir.xz * h / max(sunDir.y, .35);
    float spread = log2(max(footprint * 16., 1.));
    float a = textureLod(causticMap, q / 16. + vec2(.019, .027) * time, spread).r;
    float b = textureLod(causticMap, mat2(2., 1., -1., 2.) * q / 64. - vec2(.023, .014) * time, spread).r;
    float web = (min(a, b) * 1.6 + a * b * .9) * smoothstep(.1, .7, sunDir.y) * lit * (1. - sunVeil);
#if STYLE == 3
    vec3 sand = vec3(.12, .23, .18);
#else
    vec3 sand = lin(vec3(.66, .90, .76));
#endif
    color = mix(color, sand * sunlight + sunColor * web * (STYLE == 3 ? .16 : .34), shoal * .68);
  }
#endif

  // 雲の影の中は、空の色だけが届くので冷たくする
  color *= mix(vec3(1.), vec3(.7, .86, 1.05), cover * cloudShadowFrame.w);

  vec3 R = reflect(-V, n);
  R.y = abs(R.y);
  float fresnel = min(.02 + .98 * pow(1. - max(dot(n, V), 0.), 5.), STYLE == 3 ? .75 : .5);
#if STYLE == 1
  // 段に丸めると、波が動くたびに面の色が一度に切り替わって瞬くので、丸めない
  fresnel = min(fresnel, .375);
#endif
  color = mix(color, skyColor(R), fresnel);
#if STYLE == 3
  // 太陽の側の波は、光が抜けて緑がかる
  float toward = max(dot(normalize(-V.xz + 1e-5), normalize(sunDir.xz + 1e-5)), 0.);
  color += vec3(.004, .07, .055) * sunColor * pow(toward, 3.) * smoothstep(.02, .2, length(slope)) * (1. - fresnel) * lit;
#endif
  float highlight = max(dot(n, normalize(V + sunDir)), 0.);
#if STYLE == 3
  // 遠くは法線のばらつきを指数の小ささに置き換えて、ちらつきを防ぐ
  float shininess = mix(700., 180., smoothstep(300., 5000., dist));
  color += sunColor * pow(highlight, shininess) * 3. * shininess / 700. * unclouded;
#else
  // 月の光は弱いので、色はそのままに明るさをそろえて帯が見えるようにする
  vec3 glint = sunColor / max(max(sunColor.r, max(sunColor.g, sunColor.b)), .35);
#if STYLE == 1
  color += glint * smoothstep(.985, .998, highlight) * .3 * unclouded;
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
    float rings = ripples(p, STYLE == 3 ? 4. : 8., 1.3, footprint) + ripples(p + 3.7, STYLE == 3 ? 2. : 8., 1.7, footprint);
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
  color = mix(color, vec3(.7) * (sunColor * .7 * lit + ambientColor), surf * .6);
#else
  color = mix(color, vec3(.95) * (sunColor * .9 * lit + ambientColor), surf * (STYLE == 1 ? .6 : .85));
#endif

  if (seaDarkness > 0.) color += seaLight(p, surf, dist);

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
export function createSea(source: TerrainSource, origin: { x: number; z: number }, uniforms: TerrainUniforms, style: StyleId) {
  const wavePhases = { value: WAVES.map(() => 0) };
  const group = new THREE.Group();
  for (const [cells, matches] of [
    [TEXELS / 2, (level: number) => level < 2],
    [TEXELS / 8, (level: number) => level >= 2],
  ] as const) {
    const material = shader({
      defines: styleDefines(style),
      uniforms: { ...uniforms, wavePhases },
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
      (chunk) => matches(chunk.level) && chunk.minHeight < 1,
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
