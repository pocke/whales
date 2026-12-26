// 写実の雲。雲の配置を焼いた 3D テクスチャを低い解像度でレイマーチングし、前のフレームと混ぜてから合成する
import * as THREE from 'three';
import {
  BULK,
  CLOUD_FADE,
  createRebuildCheck,
  DISTANCE_RANGE,
  NOISE_PERIOD,
  REBUILD_DISTANCE,
  SKIP,
  VOLUME,
} from '../sim/cloudMaps';
import { CLOUD_SWELL, cloudSpaceOffset } from '../sim/clouds';
import { NOISE_SIZE } from '../sim/noiseData';
import { overcastAt } from '../sim/weather';
import type { World } from '../sim/world';
import { BAKE_WAIT, cloudBaker } from './cloudBaker';
import type { CloudsView } from './clouds';
import { COMMON, STARTS_UNDER_WATER } from './glsl';
import { FULL_SCREEN_VERTEX, fullScreenTriangle, shader, type Lighting } from './material';
import { noiseReady, noiseTexture } from './noiseTexture';

/** 雲を計算する解像度の、画面に対する比 */
const RESOLUTION = 0.5;
/** 積雲より上の、厚みの無い層。skyDistance はこれより手前に地形がある画素を除く距離で、描画の遠い端より少し手前 */
const CIRRUS = { height: 4200, period: 20480, skyDistance: 35_000 };
/** 遠くの積雲の模様が、カメラの移動に付いて動く割合 */
const FAR_DRIFT = 0.125;
/** 雨や曇りで空を覆う層の雲の高さ。カメラが昇れる高さより上にする */
const OVERCAST_HEIGHT = 2500;
const MAX_DISTANCE = 13_000;

const SCENE_DISTANCE = /* glsl */ `
uniform sampler2D depthMap;
uniform vec4 depthParams;
/** 深度バッファの値から、視線の向きの距離を求める */
float sceneZ(ivec2 p) {
  float d = texelFetch(depthMap, p, 0).r;
#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
  return exp2(d * depthParams.z) - 1.;
#else
  return depthParams.y / (d + depthParams.x);
#endif
}`;

const marchShader = /* glsl */ `
${COMMON}
precision highp sampler3D;
${SCENE_DISTANCE}
uniform sampler3D volumeMap, bulkMap, noiseMap;
uniform sampler2D skipDistanceMap, cloudBaseMap;
uniform mat4 cameraMatrix;
uniform vec4 lens;
/** xy: テクスチャの角の位置 */
uniform vec2 volumeCorner;
uniform vec3 noiseShift;
uniform vec2 cirrusShift, farShift;
uniform float sunVeil, overcast;
uniform float frame;
in vec2 vUv;
// 出力を 2 つにすると、ANGLE の Direct3D は最初の描画でこのシェーダーを作り直して画面が止まるので、1 つに詰める
layout(location = 0) out highp uvec4 outPacked;

float surface(vec3 p) {
  vec3 uvw = vec3((p.x - volumeCorner.x) / ${VOLUME.size}.,
                  (p.y - ${VOLUME.bottom}.) / ${VOLUME.top - VOLUME.bottom}.,
                  (p.z - volumeCorner.y) / ${VOLUME.size}.);
  if (any(lessThan(uvw.xz, vec2(0.))) || any(greaterThan(uvw.xz, vec2(1.)))) return ${DISTANCE_RANGE.max}.;
  return textureLod(volumeMap, uvw, 0.).r * ${DISTANCE_RANGE.max - DISTANCE_RANGE.min}. + ${DISTANCE_RANGE.min}.;
}

/** spacing は視線を進む刻み。それより細かい凹凸は、拾い損ねて縞になるので、粗いミップを読んでならす */
vec4 noiseAt(vec3 p, float period, float spacing) {
  return textureLod(noiseMap, (p + noiseShift) / period, log2(max(spacing * ${NOISE_SIZE * 0.6} / period, 1.)));
}

/** 底からの高さ h の点で、雲の表面を外へ押し出す長さ。セルノイズを足してもくもくさせ、底の近くは平らにする */
float billows(vec3 p, float h, float spacing) {
  vec4 n = noiseAt(p, ${NOISE_PERIOD.shape}., spacing);
  return ((n.a - .5) * 170. + (n.r - .5) * 60.) * mix(.25, 1., smoothstep(0., 250., h));
}

float puffs(vec3 p, float h, float spacing) {
  return (noiseAt(p, ${NOISE_PERIOD.puff}., spacing).a - .45) * 140. * mix(.2, 1., smoothstep(0., 200., h));
}

/** detail は細かい凹凸を読むときの刻み。近くは 0 にして一番細かい段を読む */
float density(vec3 p, float sd, float h, float bulk, float bump, float spacing, float detail) {
  vec4 fine = noiseAt(p, ${NOISE_PERIOD.detail}., detail);
  float erosion = billows(p, h, spacing) * bulk + bump
    + ((fine.a - .45) * 60. + (fine.g - .5) * 30.) * mix(.3, 1., smoothstep(0., 150., h));
  // 焼いた距離は内側へ ${-DISTANCE_RANGE.min}m で頭打ちなので、削りすぎると芯まで抜けて穴になる
  float edge = -sd + max(erosion, -38.);
  // 焼いた距離の升目より小さい雲は、輪郭に升目の角が出るので、縁のぼけた薄いちぎれ雲にする
  float solid = smoothstep(.3, .9, bulk);
  float soft = mix(110., mix(60., 16., smoothstep(50., 350., h)), solid);
  return clamp(edge / soft, 0., 1.) * smoothstep(-10., 40., h) * mix(.3, 1., solid);
}

/**
 * レイマーチングする範囲より遠くの積雲の列。水平に distance だけ離れた壁との交点で、底が平らで頭の高さがまちまちな影を描く。
 * 壁はカメラに付いて動くので、模様の位置をカメラの移動より小さくずらし、泳ぐ間に形が変わるのを遅くする。
 * 戻り値の x は被覆率、y は底からの高さの割合
 */
vec2 farCumulus(vec3 ro, vec3 rd, float distance, float base, float slice) {
  float level = length(rd.xz);
  vec2 q = rd.xz / level * distance + farShift;
  float y = ro.y + rd.y / level * distance;
  if (y < base - 80. || y > base + 1300.) return vec2(0.);
  // CIRRUS.period の整数分の一で割ると、原点が移っても模様が動かない
  float tower = textureLod(noiseMap, vec3(q / ${CIRRUS.period / 2}., slice).xzy, 0.).a;
  vec4 bumps = textureLod(noiseMap, vec3(q.x, y * 1.6, q.y) / ${CIRRUS.period / 16}., 1.);
  // 高さを平方根で立ち上げると、頭が尖らず丸い山になる
  float top = base + sqrt(smoothstep(.34, .72, tower)) * 850. + (bumps.a - .5) * 500.;
  base += (bumps.g - .5) * 110.;
  float cover = smoothstep(0., 90., top - y) * smoothstep(-25., 35., y - base) * smoothstep(.34, .44, tower);
  return vec2(cover, clamp((y - base) / max(top - base, 1.), 0., 1.));
}

/** 風に流れる筋の形の薄い雲。footprint は 1 画素が覆う長さ (m)。CIRRUS.period の整数分の一で割ると、原点が移っても模様が動かない */
float cirrus(vec2 p, float footprint) {
  vec2 q = p + cirrusShift;
  float lod = log2(max(footprint / ${CIRRUS.period / 8 / NOISE_SIZE}., 1.));
  float patchy = textureLod(noiseMap, vec3(q / ${CIRRUS.period}., .21).xzy, 0.).a;
  vec2 stretched = vec2((q.x + q.y) / ${CIRRUS.period}. + patchy * .5, (q.y - q.x) / ${CIRRUS.period / 4}.);
  float streak = textureLod(noiseMap, vec3(stretched, .63).xzy, lod).g;
  // 進む向きに長い細い繊維を重ね、ぼけた帯に見えないようにする
  vec2 fibres = vec2((q.x + q.y) / ${CIRRUS.period / 4}. + patchy * 2.5 + streak, (q.y - q.x) / ${CIRRUS.period / 32}.);
  float fibreLod = log2(max(footprint / ${CIRRUS.period / 32 / NOISE_SIZE}., 1.));
  float fibre = textureLod(noiseMap, vec3(fibres, .37).xzy, fibreLod).b;
  return smoothstep(.5, .78, patchy) * smoothstep(.3, .75, streak) * smoothstep(.36, .66, fibre) * .32;
}

/** 層の下面の明暗。大きなうねりに、ちぎれた濃い所を重ねる */
float overcastShade(vec2 p, float footprint) {
  vec2 q = p + cirrusShift;
  float lod = log2(max(footprint / ${CIRRUS.period / 8 / NOISE_SIZE}., 1.));
  float swellLod = log2(max(footprint / ${CIRRUS.period / 2 / NOISE_SIZE}., 1.));
  float swell = textureLod(noiseMap, vec3(q / ${CIRRUS.period / 2}., .55).xzy, swellLod).a;
  float ragged = textureLod(noiseMap, vec3(q / ${CIRRUS.period / 8}. + swell * .4, .13).xzy, lod).g;
  return clamp((swell - .5) * 1.3 + (ragged - .5) * 1.4 + .5, 0., 1.);
}

void main() {
  vec2 jitter = vec2(fract(frame * .7548776662), fract(frame * .5698402909)) - .5;
  vec2 ndc = vUv * 2. - 1. + jitter * 2. * fwidth(vUv);
  vec3 view = vec3((ndc.x + lens.z) / lens.x, (ndc.y + lens.w) / lens.y, -1.);
  float stretch = length(view);
  vec3 rd = mat3(cameraMatrix) * (view / stretch);
  vec3 ro = cameraMatrix[3].xyz;

  // 4 画素のうち、市松模様に手前と奥を拾い、拡大するときに両方を選べるようにする
  ivec2 full = textureSize(depthMap, 0);
  ivec2 corner = clamp(ivec2(vUv * vec2(full) - .5), ivec2(0), full - 2);
  vec4 z = vec4(sceneZ(corner), sceneZ(corner + ivec2(1, 0)), sceneZ(corner + ivec2(0, 1)), sceneZ(corner + 1));
  float nearest = min(min(z.x, z.y), min(z.z, z.w)), farthest = max(max(z.x, z.y), max(z.z, z.w));
  float clipDistance = (((int(gl_FragCoord.x) + int(gl_FragCoord.y)) & 1) == 0 ? nearest : farthest) * stretch;

  float a = (${VOLUME.bottom}. - ro.y) / rd.y, b = (${VOLUME.top}. - ro.y) / rd.y;
  float t0 = max(min(a, b), 0.), t1 = min(min(max(a, b), clipDistance), ${MAX_DISTANCE}.);
  float T = 1., weight = 0., weighted = 0.;
  vec3 sum = vec3(0.);
  // 値をフレームごとにずらすだけだと斜めの縞が残るので、模様の位置をずらす
  float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy + 5.588238 * mod(frame, 64.), vec2(.06711056, .00583715))));
  float m = dot(rd, sunDir);
  float phase = mix(.55 + .45 * pow(max(m, 0.), 6.) * 2.2, 1., .3);
  float t = t0 + noise * 30.;
  // カメラが雲の中にあるほど 1。境目で画が切り替わらないように、距離で連続に変える
  float within = smoothstep(40., -40., surface(ro));
  for (int i = 0; i < 128; i++) {
    if (t >= t1 || T < .03) break;
    vec3 p = ro + rd * t;
    float step = max(26., t * .016);
    float sd = surface(p);
    // ノイズで膨らむ分より遠ければ、距離だけ一気に進める
    if (sd > ${CLOUD_SWELL}.) {
      // 3D の距離は近くしか持たないので、遠くは水平方向の距離の地図で進む。斜めの視線でも進み過ぎない
      vec2 uv = (p.xz - volumeCorner) / ${VOLUME.size}.;
      float sideways = textureLod(skipDistanceMap, uv, 0.).r * ${SKIP.max}. - ${(VOLUME.size / SKIP.texels).toFixed(1)} - 110.;
      t += max(max(sd - 110., sideways), step);
      continue;
    }
    float fade = 1. - smoothstep(${CLOUD_FADE.start}., ${CLOUD_FADE.end}., length(p.xz - ro.xz));
    float base = 0., bulk = 1., h = 0., bump = 0., dense = 0.;
    if (fade > 0.) {
      vec2 at = (p.xz - volumeCorner) / ${VOLUME.size}.;
      base = textureLod(cloudBaseMap, at, 0.).r * ${VOLUME.top - VOLUME.bottom}. + ${VOLUME.bottom}.;
      h = p.y - base;
      // 底より下は密度が 0 になるので、ノイズを読まない
      if (h > -10.) {
        bulk = textureLod(bulkMap, vec3(at.x, (p.y - ${VOLUME.bottom}.) / ${VOLUME.top - VOLUME.bottom}., at.y), 0.).r;
        bump = puffs(p, h, step) * bulk;
        dense = density(p, sd, h, bulk, bump, step, step * smoothstep(3000., 8000., t)) * fade;
      }
    }
    if (dense > .004) {
      float depth = 0.;
      float reach = 0.;
      for (int k = 1; k <= 3; k++) {
        float span = float(k * k) * 24.;
        vec3 q = p + sunDir * (reach + span * .5);
        reach += span;
        float above = q.y - base;
        float edge = -surface(q);
        // 一番遠い点は粗い形で足りるので、ノイズを読まない
        if (k < 3) edge += billows(q, above, max(step, span)) * bulk;
        // 近くの 1 点は小さいこぶも数え、こぶの間に陰を落とす
        if (k == 1) edge += puffs(q, above, step) * bulk;
        depth += clamp(edge / 60., 0., 1.) * smoothstep(-10., 40., above) * span;
      }
      float powder = 1. - exp(-depth * .03 - dense * 2.5) * .5;
      float height = smoothstep(0., 450., h);
      // 雲の中で何度も散乱した光は、奥まで届き、向きの偏りも薄れる。減り方の違う 3 つを重ねて近似する
      float scattered = exp(-depth * .03) * 1.25 * phase + exp(-depth * .009) * .24 * mix(phase, 1., .5) + exp(-depth * .002) * .13;
      // 太陽の側を向いたとき、薄い縁が明るく光る
      float rim = pow(max(m, 0.), 8.) * exp(-depth * .03) * (1. - dense) * 1.5;
      vec3 light = sunColor * (scattered * powder + rim) * mix(.75, 1., height)
        + ambientColor * vec3(.9, .96, 1.1) * mix(.6, 1.05, height);
      light *= mix(.72, 1.12, smoothstep(-45., 40., bump));
      // 雲の中は四方からの散乱で明るい。外から見た陰の色にすると、曇りの夜のように沈む
      vec3 inner = (sunColor * .6 + ambientColor * vec3(.95, .98, 1.03)) * mix(.86, 1., exp(-depth * .006));
      light = mix(light, inner, within * (1. - smoothstep(150., 450., t)));
      float e = exp(-dense * step * .04);
      float w = T * (1. - e);
      sum += w * light * .62;
      weight += w;
      weighted += w * t;
      T *= e;
    }
    t += step;
  }

  float alpha = 1. - T;
  vec3 cirrusColor = vec3(0.);
  float cirrusAlpha = 0.;
  // 透けきらない値は切り上げ、空が薄く残らないようにする
  alpha = clamp(alpha / .97, 0., 1.);
  // 手前の壁から順に重ねる
  vec3 farColor = vec3(0.);
  float farAlpha = 0.;
  // 厚みの無い壁は、上や下向きの視線からは切り絵に見えるので、低い所から水平線を見るときだけ描く
  float horizon = (1. - smoothstep(350., 1300., ro.y)) * smoothstep(-.02, .015, rd.y);
  if (horizon > 0. && rd.y < .14 && alpha < 1.) {
    for (int i = 0; i < 2; i++) {
      float away = i == 0 ? 15000. : 24000.;
      if (clipDistance < away) break;
      vec2 cloudiness = farCumulus(ro, rd, away, i == 0 ? 750. : 900., i == 0 ? .37 : .81);
      float cover = cloudiness.x * (i == 0 ? .92 : .8) * horizon * (1. - farAlpha) * (1. - alpha);
      if (cover <= 0.) continue;
      vec3 lit = sunColor * mix(.22, .62, cloudiness.y) * (.8 + .2 * phase) + ambientColor * mix(.45, 1., cloudiness.y);
      // 遠いほど空気の色に沈む
      farColor += applyFog(mix(lit, skyColor(rd), i == 0 ? .2 : .45), ro + rd * away) * cover;
      farAlpha += cover;
    }
  }

  float ceilingDistance = (${OVERCAST_HEIGHT}. - ro.y) / rd.y;
  float behind = (1. - alpha) * (1. - farAlpha);
  if (overcast > 0. && rd.y > 0. && behind > 0. && clipDistance > min(ceilingDistance, ${CIRRUS.skyDistance}.)) {
    float shade = overcastShade(ro.xz + rd.xz * ceilingDistance, ceilingDistance * .002 / rd.y);
    vec3 lit = ambientColor * mix(.45, 1.1, shade) + sunColor * .2 * shade;
    float cover = overcast * smoothstep(0., .1, rd.y) * mix(.75, 1., 1. - shade) * behind;
    vec3 ceiling = mix(skyColor(rd), lit, smoothstep(.02, .3, rd.y));
    if (mist.x > 0.) ceiling = mix(ceiling, mistColor(rd), mistAmount(ro, rd, ceilingDistance));
    farColor += ceiling * cover;
    farAlpha += cover;
  }

  float high = (${CIRRUS.height}. - ro.y) / rd.y;
  if (rd.y > .03 && alpha < 1. && farAlpha < 1. && sunVeil < 1. && overcast < 1. && clipDistance > min(high, ${CIRRUS.skyDistance}.)) {
    float veil = cirrus(ro.xz + rd.xz * high, high * .002 / rd.y) * smoothstep(.03, .2, rd.y) * (1. - alpha) * (1. - farAlpha) * (1. - sunVeil) * (1. - overcast);
    vec3 lit = sunColor * (.5 + .5 * phase) + ambientColor * .7;
    cirrusColor = mix(lit, applyFog(lit, ro + rd * high), .5) * veil;
    cirrusAlpha = veil;
  }
  float distance = weight > 0. ? weighted / weight : min(clipDistance, ${MAX_DISTANCE}.);
  vec3 color = vec3(0.);
  if (weight > 0.) color = applyFog(sum / weight, ro + rd * distance) * alpha;
  vec4 cloud = vec4(color + cirrusColor + farColor, alpha + cirrusAlpha + farAlpha);
  // 半精度に収まるように km で持つ
  vec2 distances = vec2(distance, min(clipDistance, 60000.)) / 1000.;
  outPacked = uvec4(packHalf2x16(cloud.rg), packHalf2x16(cloud.ba), packHalf2x16(distances), 0u);
}`;

const splitShader = /* glsl */ `
uniform highp usampler2D packedMap;
layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outInfo;

void main() {
  uvec4 packed = texelFetch(packedMap, ivec2(gl_FragCoord.xy), 0);
  outColor = vec4(unpackHalf2x16(packed.x), unpackHalf2x16(packed.y));
  outInfo = vec4(unpackHalf2x16(packed.z), 0., 1.);
}`;

const resolveShader = /* glsl */ `
uniform sampler2D currentColor, currentInfo, historyColor, historyInfo;
uniform mat4 cameraMatrix, previousViewProjection;
uniform vec4 lens;
uniform vec3 shift;
uniform float historyWeight;
in vec2 vUv;
layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outInfo;

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 last = textureSize(currentColor, 0) - 1;
  vec4 color = texelFetch(currentColor, p, 0);
  vec4 info = texelFetch(currentInfo, p, 0);
  vec4 low = color, high = color;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec4 c = texelFetch(currentColor, clamp(p + ivec2(x, y), ivec2(0), last), 0);
      low = min(low, c);
      high = max(high, c);
    }
  }
  vec2 ndc = vUv * 2. - 1.;
  vec3 ray = normalize(mat3(cameraMatrix) * vec3((ndc.x + lens.z) / lens.x, (ndc.y + lens.w) / lens.y, -1.));
  vec4 clip = previousViewProjection * vec4(cameraMatrix[3].xyz + ray * info.r * 1000. + shift, 1.);
  vec2 uv = clip.xy / clip.w * .5 + .5;
  float weight = historyWeight;
  if (clip.w <= 0. || any(lessThan(uv, vec2(0.))) || any(greaterThan(uv, vec2(1.)))) weight = 0.;
  if (weight > 0.) {
    vec4 history = texture(historyColor, uv);
    float previousClip = texture(historyInfo, uv).g;
    // 手前の物体が動いた画素は、前の結果をほとんど使わない
    if (abs(previousClip - info.g) > .25 * min(previousClip, info.g) + .005) weight *= .4;
    color = mix(color, clamp(history, low, high), weight);
  }
  outColor = color;
  outInfo = info;
}`;

const compositeShader = /* glsl */ `
${SCENE_DISTANCE}
uniform sampler2D sceneColor, cloudColor, cloudInfo;
uniform mat4 cameraMatrix;
uniform vec4 lens;
uniform float waterLevel;
in vec2 vUv;
out vec4 outColor;

${STARTS_UNDER_WATER}
void main() {
  vec4 scene = texelFetch(sceneColor, ivec2(gl_FragCoord.xy), 0);
  vec2 ndc = vUv * 2. - 1.;
  // 水中から始まる視線には重ねない
  vec3 ray = normalize(mat3(cameraMatrix) * vec3((ndc.x + lens.z) / lens.x, (ndc.y + lens.w) / lens.y, -1.));
  if (startsUnderWater(ray, -cameraMatrix[2].xyz)) {
    outColor = scene;
    return;
  }
  float stretch = length(vec3((ndc.x + lens.z) / lens.x, (ndc.y + lens.w) / lens.y, -1.));
  float here = min(sceneZ(ivec2(gl_FragCoord.xy)) * stretch / 1000., 60.);
  ivec2 size = textureSize(cloudColor, 0);
  vec2 position = vUv * vec2(size) - .5;
  ivec2 base = ivec2(floor(position));
  vec2 f = position - vec2(base);
  vec4 sum = vec4(0.);
  float total = 0.;
  for (int y = 0; y < 2; y++) {
    for (int x = 0; x < 2; x++) {
      ivec2 q = clamp(base + ivec2(x, y), ivec2(0), size - 1);
      float there = texelFetch(cloudInfo, q, 0).g;
      // 手前の物体で打ち切った距離が近い画素ほど重くする
      float match = 1. / (.02 + abs(there - here) / max(here, .001));
      float w = ((x == 0 ? 1. - f.x : f.x) * (y == 0 ? 1. - f.y : f.y) + .02) * match;
      sum += texelFetch(cloudColor, q, 0) * w;
      total += w;
    }
  }
  vec4 cloud = sum / total;
  // alpha は裂け目の合成が使う被覆率。打ち抜いた所にも雲は重なるので、雲の分を足す
  outColor = scene * (1. - cloud.a) + cloud;
}`;

/** 色と、雲と地形までの距離。距離は 2 つの値しか使わない */
const half = () => {
  const target = new THREE.WebGLRenderTarget(1, 1, { count: 2, type: THREE.HalfFloatType, depthBuffer: false });
  target.textures[1]!.format = THREE.RGFormat;
  return target;
};

/** レイマーチの結果を、色と距離を半精度にして詰めたもの */
const packedHalf = () =>
  new THREE.WebGLRenderTarget(1, 1, {
    format: THREE.RGBAIntegerFormat,
    type: THREE.UnsignedIntType,
    internalFormat: 'RGBA32UI',
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    depthBuffer: false,
  });

/** 雲を重ねた後に描くもの。手前の物体には depth を読んで隠れる */
export interface Overlay {
  scene: THREE.Scene;
  depth: { value: THREE.Texture | null };
}

export function createRealisticClouds(lighting: Lighting, overlay: Overlay | null = null): CloudsView {
  const volume = new THREE.Data3DTexture(
    new Uint8Array(VOLUME.columns * VOLUME.layers * VOLUME.columns),
    VOLUME.columns,
    VOLUME.layers,
    VOLUME.columns,
  );
  volume.format = THREE.RedFormat;
  volume.magFilter = volume.minFilter = THREE.LinearFilter;
  volume.unpackAlignment = 1;
  const skip = new THREE.DataTexture(new Uint8Array(SKIP.texels * SKIP.texels), SKIP.texels, SKIP.texels, THREE.RedFormat);
  skip.magFilter = skip.minFilter = THREE.LinearFilter;
  const bases = new THREE.DataTexture(new Uint8Array(SKIP.texels * SKIP.texels), SKIP.texels, SKIP.texels, THREE.RedFormat);
  bases.magFilter = bases.minFilter = THREE.LinearFilter;
  const bulks = new THREE.Data3DTexture(
    new Uint8Array(BULK.columns * BULK.layers * BULK.columns),
    BULK.columns,
    BULK.layers,
    BULK.columns,
  );
  bulks.format = THREE.RedFormat;
  bulks.magFilter = bulks.minFilter = THREE.LinearFilter;
  bulks.unpackAlignment = 1;
  const outdated = createRebuildCheck(REBUILD_DISTANCE);
  const volumeCenter = { x: 0, z: 0 };
  let baking = false;
  let built = false;

  /** カメラの位置を、雲の配置の座標にする */
  const cloudPosition = (view: THREE.Camera) => {
    const offset = cloudSpaceOffset(world.origin, world.clock.weatherSeconds);
    return { offset, x: view.position.x + offset.x, z: view.position.z + offset.z };
  };

  function updateVolume(x: number, z: number) {
    if (baking || !outdated(x, z, world.clouds.revision, performance.now() / 1000)) return;
    baking = true;
    cloudBaker.bake(
      { kind: 'volume', field: world.clouds, x, z },
      ([distances, sideways, floors, sizes]) => {
        baking = false;
        built = true;
        volume.image.data = distances!;
        volume.needsUpdate = true;
        skip.image.data = sideways!;
        skip.needsUpdate = true;
        bases.image.data = floors!;
        bases.needsUpdate = true;
        bulks.image.data = sizes!;
        bulks.needsUpdate = true;
        volumeCenter.x = x;
        volumeCenter.z = z;
      },
      () => (baking = false),
    );
  }

  const packed = packedHalf();
  const raw = half();
  let history = half();
  let next = half();
  const output = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });

  const camera = {
    depthMap: { value: null as THREE.Texture | null },
    depthParams: { value: new THREE.Vector4() },
    cameraMatrix: { value: new THREE.Matrix4() },
    lens: { value: new THREE.Vector4() },
  };
  const march = {
    volumeMap: { value: volume },
    skipDistanceMap: { value: skip },
    cloudBaseMap: { value: bases },
    bulkMap: { value: bulks },
    noiseMap: { value: noiseTexture() },
    volumeCorner: { value: new THREE.Vector2() },
    noiseShift: { value: new THREE.Vector3() },
    cirrusShift: { value: new THREE.Vector2() },
    farShift: { value: new THREE.Vector2() },
    overcast: { value: 0 },
    frame: { value: 0 },
  };
  const resolve = {
    currentColor: { value: raw.textures[0]! },
    currentInfo: { value: raw.textures[1]! },
    historyColor: { value: null as THREE.Texture | null },
    historyInfo: { value: null as THREE.Texture | null },
    previousViewProjection: { value: new THREE.Matrix4() },
    shift: { value: new THREE.Vector3() },
    historyWeight: { value: 0 },
  };
  const composite = {
    sceneColor: { value: null as THREE.Texture | null },
    cloudColor: { value: null as THREE.Texture | null },
    cloudInfo: { value: null as THREE.Texture | null },
  };
  const pass = (uniforms: Record<string, THREE.IUniform>, fragmentShader: string) =>
    new THREE.Scene().add(
      fullScreenTriangle(
        shader({ uniforms, vertexShader: FULL_SCREEN_VERTEX, fragmentShader, depthTest: false, depthWrite: false }),
      ),
    );
  const marchScene = pass({ ...lighting, ...camera, ...march }, marchShader);
  const splitScene = pass({ packedMap: { value: packed.texture } }, splitShader);
  // 先回りの用意は描き先の複製に描くので、packed が未確保のまま読むことがある。
  // three.js は未確保のテクスチャの代わりに整数でない空テクスチャを結ぶので、GL のエラーになる
  splitScene.onBeforeRender = (renderer) => {
    const target = renderer.getRenderTarget();
    renderer.initRenderTarget(packed);
    renderer.setRenderTarget(target);
  };
  const resolveScene = pass({ ...camera, ...resolve }, resolveShader);
  const compositeScene = pass({ ...camera, ...composite, waterLevel: lighting.waterLevel }, compositeShader);
  const screen = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const previousOffset = { x: 0, z: 0 };
  let world: World;
  let valid = false;
  let listening = false;
  let compiled = false;

  return {
    object: new THREE.Group(),
    // 前の結果を 9 割残すので、32 回で最初の画の寄与が 4% を切る
    settleFrames: 32,
    passes: () => [
      { object: marchScene, target: packed },
      { object: splitScene, target: raw },
      { object: resolveScene, target: next },
      { object: compositeScene, target: output },
      ...(overlay ? [{ object: overlay.scene, target: output }] : []),
    ],
    release() {
      for (const target of [packed, raw, history, next, output]) target.dispose();
      // 確保し直した履歴は空なので混ぜない
      valid = false;
    },
    restart() {
      valid = false;
    },
    async warmUp(renderer, view) {
      // 前の合成で履歴を入れ替えたまま描くと、描き先と同じテクスチャを読む
      resolve.historyColor.value = history.textures[0]!;
      resolve.historyInfo.value = history.textures[1]!;
      for (const [scene, target] of [[marchScene, packed], [splitScene, raw], [resolveScene, next], [compositeScene, output]] as const) {
        renderer.setRenderTarget(target);
        const compiling = renderer.compileAsync(scene, screen);
        renderer.setRenderTarget(null);
        await compiling;
        // ドライバによっては最初に描くときにも止まるので、1 パスずつ別のフレームで描いておく
        renderer.setRenderTarget(target);
        renderer.render(scene, screen);
        renderer.setRenderTarget(null);
        await new Promise(requestAnimationFrame);
      }
      compiled = true;
      // 格子と雑音が Worker から届く前の合成は雲を描かないので、届くまで待つ。届かなくても切り替えは進める
      const deadline = performance.now() + BAKE_WAIT;
      do {
        const { x, z } = cloudPosition(view);
        updateVolume(x, z);
        await new Promise(requestAnimationFrame);
      } while ((baking || !noiseReady()) && performance.now() < deadline);
    },
    update(state: World) {
      world = state;
    },
    prepare(renderer) {
      if (!listening) {
        listening = true;
        renderer.domElement.addEventListener('webglcontextrestored', () => (valid = false));
      }
    },
    composite(renderer, view, source) {
      const { offset, x, z } = cloudPosition(view);
      updateVolume(x, z);
      if (!compiled) {
        compiled = true;
        // 地図が届いた後の最初の描画でコンパイルすると、そのフレームが止まるので、先に始めておく
        for (const scene of [marchScene, splitScene, resolveScene, compositeScene]) renderer.compile(scene, screen);
      }
      if (!built || !noiseReady()) return source.texture;
      march.volumeCorner.value.set(volumeCenter.x - VOLUME.size / 2 - offset.x, volumeCenter.z - VOLUME.size / 2 - offset.z);
      // shape の周期で割った余りにすると、どのノイズもずれない
      const wrap = (v: number) => ((v % NOISE_PERIOD.shape) + NOISE_PERIOD.shape) % NOISE_PERIOD.shape;
      march.noiseShift.value.set(wrap(offset.x), 0, wrap(offset.z));
      march.cirrusShift.value.set(offset.x % CIRRUS.period, offset.z % CIRRUS.period);
      const slowly = (v: number) => (v * FAR_DRIFT) % CIRRUS.period;
      march.farShift.value.set(slowly(x), slowly(z));
      march.overcast.value = overcastAt(world.weather.overcast, view.position.y);
      march.frame.value = (march.frame.value + 1) % 1024;

      const width = Math.max(1, Math.round(source.width * RESOLUTION));
      const height = Math.max(1, Math.round(source.height * RESOLUTION));
      if (raw.width !== width || raw.height !== height) {
        for (const target of [packed, raw, history, next]) target.setSize(width, height);
        valid = false;
      }
      output.setSize(source.width, source.height);

      const p = view.projectionMatrix.elements;
      camera.depthMap.value = source.depthTexture;
      camera.depthParams.value.set(p[10]!, p[14]!, Math.log2(view.far + 1), 0);
      camera.cameraMatrix.value.copy(view.matrixWorld);
      camera.lens.value.set(p[0]!, p[5]!, p[8]!, p[9]!);

      screen.position.setFromMatrixPosition(view.matrixWorld);
      // この 2 パスは全画素を上書きする。消すと 1 フレームの GPU 時間が増えるので、消さずに描く
      const { autoClear } = renderer;
      renderer.autoClear = false;
      renderer.setRenderTarget(packed);
      renderer.render(marchScene, screen);
      renderer.setRenderTarget(raw);
      renderer.render(splitScene, screen);
      renderer.autoClear = autoClear;

      resolve.historyColor.value = history.textures[0]!;
      resolve.historyInfo.value = history.textures[1]!;
      resolve.shift.value.set(offset.x - previousOffset.x, 0, offset.z - previousOffset.z);
      resolve.historyWeight.value = valid ? 0.9 : 0;
      renderer.setRenderTarget(next);
      renderer.render(resolveScene, screen);

      resolve.previousViewProjection.value.multiplyMatrices(view.projectionMatrix, view.matrixWorldInverse);
      previousOffset.x = offset.x;
      previousOffset.z = offset.z;
      valid = true;
      [history, next] = [next, history];

      composite.sceneColor.value = source.texture;
      composite.cloudColor.value = history.textures[0]!;
      composite.cloudInfo.value = history.textures[1]!;
      renderer.setRenderTarget(output);
      renderer.render(compositeScene, screen);
      if (overlay) {
        overlay.depth.value = source.depthTexture;
        renderer.autoClear = false;
        renderer.render(overlay.scene, view);
        renderer.autoClear = autoClear;
      }
      document.body.dataset.clouds = 'drawn';
      return output.texture;
    },
  };
}
