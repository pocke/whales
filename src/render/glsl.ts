import { PATTERN_PERIOD, SWELLS } from '../sim/terrainWaves';
import { SEE_THROUGH_LEVEL } from './seeThrough';

/** underwaterRay の中身。forward はカメラの向き。viewMatrix がカメラと違うパスは、これを直接使う */
export const STARTS_UNDER_WATER = /* glsl */ `
bool startsUnderWater(vec3 direction, vec3 forward) {
  if (cameraPosition.y - waterLevel > 3.) return false;
  return cameraPosition.y + direction.y * 2. / max(dot(direction, forward), .2) < waterLevel;
}
`;

/**
 * sunDir / sunColor は主な光源。昼は太陽、夜は月になる。
 * uniform は createLighting のものを丸ごと渡す。
 */
export const COMMON = /* glsl */ `
uniform vec3 sunDir, sunColor, ambientColor;
uniform sampler2D skyTex, cloudShadowMap;
/** xy: 影の地図の角の位置, z: 1 / 一辺の長さ, w: 影の濃さ */
uniform vec4 cloudShadowFrame;
/** x: 霧の濃さ, y: 霧の色に使う空の向きの高さの下限 */
uniform vec2 fogParams;
/** カメラが雲の中にある濃さ */
uniform float cameraCloud;
uniform vec3 cloudFogColor;
/** 低い所に溜まる霧。x: 海面での濃さ (1/m), y: 薄れる高さの逆数 */
uniform vec2 mist;
/** カメラの真上の水面の高さと、水中の揺らぎを進める秒 */
uniform float waterLevel, waterTime;
/** 一番高い波の山の高さ (m) */
uniform float waveReach;
uniform vec3 waterDeep, waterMid, waterBright;
uniform sampler2D causticMap;

/** xyz: 音の波の出た位置, w: 先端までの距離 */
uniform vec4 echoWave;
/** xyz: 波の向き, w: 強さ */
uniform vec4 echoAim;

/** 音の波が通ったところの明るさ (0〜1) */
float echoBand(vec3 p) {
  if (echoAim.w <= 0.) return 0.;
  vec3 d = p - echoWave.xyz;
  float r = length(d);
  float behind = echoWave.w - r;
  if (behind < 0.) return 0.;
  return echoAim.w * smoothstep(.2, .6, dot(d, echoAim.xyz) / max(r, 1.)) * exp(-behind / 300.);
}
const vec3 ECHO_COLOR = vec3(.3, .85, 1.);

float hash2(ivec2 p) {
  uint n = uint(p.x) * 1597334677u ^ uint(p.y) * 3812015801u;
  n = (n ^ (n >> 15)) * 2246822519u;
  n ^= n >> 13;
  n *= 3266489917u;
  n ^= n >> 16;
  return float(n >> 8) / 16777215.;
}
float hash3(ivec3 p) { return hash2(ivec2(p.x + p.z * 7919, p.y + p.z * 104729)); }
// noise3 で hash3 を 8 回呼ぶと、D3D のコンパイラは呼び出しを全部展開して遅くなるので、4 隅ずつまとめて計算する
vec4 hash2x4(ivec4 x, ivec4 y) {
  uvec4 n = uvec4(x) * 1597334677u ^ uvec4(y) * 3812015801u;
  n = (n ^ (n >> 15)) * 2246822519u;
  n ^= n >> 13;
  n *= 3266489917u;
  n ^= n >> 16;
  return vec4(n >> 8) / 16777215.;
}
float noise3(vec3 x) {
  ivec3 i = ivec3(floor(x));
  vec3 f = fract(x);
  f = f * f * (3. - 2. * f);
  ivec4 a = i.x + i.z * 7919 + ivec4(0, 1, 0, 1), b = i.y + i.z * 104729 + ivec4(0, 0, 1, 1);
  vec4 near = hash2x4(a, b), far = hash2x4(a + 7919, b + 104729);
  return mix(
    mix(mix(near.x, near.y, f.x), mix(near.z, near.w, f.x), f.y),
    mix(mix(far.x, far.y, f.x), mix(far.z, far.w, f.x), f.y),
    f.z);
}
float fbm3(vec3 p, int octaves) {
  float a = .5, s = 0.;
  for (int i = 0; i < octaves; i++) { s += a * noise3(p); p = p * 2.03 + 9.1; a *= .5; }
  return s;
}
vec3 lin(vec3 c) { return pow(c, vec3(2.2)); }

/** 空の色は、地平線の近くを細かくした正距円筒図法のテクスチャに焼いてある (sky.ts) */
vec3 skyColor(vec3 d) {
  float v = asin(clamp(d.y, -1., 1.)) * ${2 / Math.PI};
  return textureLod(skyTex, vec2(atan(d.z, d.x) * ${1 / (2 * Math.PI)} + .5, .5 + .5 * sign(v) * sqrt(abs(v))), 0.).rgb;
}

/** from から向き dir へ range だけ進む間に霧が覆う割合 */
float mistAmount(vec3 from, vec3 dir, float range) {
  if (mist.x <= 0.) return 0.;
  float y0 = max(from.y, 0.), y1 = max(from.y + dir.y * range, 0.);
  float low = exp(-y0 * mist.y);
  float mean = abs(y1 - y0) < 1. ? low : (low - exp(-y1 * mist.y)) / ((y1 - y0) * mist.y);
  return 1. - exp(-mist.x * mean * range);
}

/** 霧の色。向いた方の地平線の空を混ぜて、白一色にしない */
vec3 mistColor(vec3 d) {
  return mix(cloudFogColor * .85, skyColor(normalize(vec3(d.x, .06, d.z))), .45);
}

${STARTS_UNDER_WATER}
/**
 * この画素の視線が水中から始まるか。近クリップ面 (renderer.ts の 2 m) を抜ける高さで分けるので、
 * カメラが水面をまたぐ間は、画面の途中で水中と空中に分かれる
 */
bool underwaterRay(vec3 direction) {
  return startsUnderWater(direction, -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]));
}
bool underwaterPixel(vec3 worldPosition) { return underwaterRay(normalize(worldPosition - cameraPosition)); }

vec3 waterLight() {
  return max(sunColor * max(sunDir.y, .15) * .7 + ambientColor * .8, vec3(.05, .08, .14));
}

/** 水中で、その向きに何も無いときの色。上ほど明るく、深いほど暗い青になる */
vec3 waterColor(vec3 d) {
#if defined(STYLE) && STYLE == 3
  float sunk = max(waterLevel - cameraPosition.y, 0.);
  // 太陽が低くても、水の中は空全体の光で青く見える。夜は月の色が暗いので暗いまま
  // 夕方の橙の光をそのまま掛けると水が緑に濁るので、明るさに寄せる
  vec3 direct = mix(sunColor, vec3(dot(sunColor, vec3(.3, .55, .15))) * vec3(.85, 1., 1.15), .6);
  vec3 lit = max(direct * max(sunDir.y, .6) * .8 + ambientColor * 1.15, vec3(.05, .08, .14));
  float upward = max(d.y, 0.);
  vec3 water = mix(waterDeep, waterMid, smoothstep(-.8, .35, d.y));
  water = mix(water, waterBright, upward * upward * upward * .6);
  // 浅い所は緑がかった明るい青、深くなるほど赤と緑が先に減って藍になる
  water *= exp(-sunk * vec3(.05, .015, .008));
  float aside = max(dot(d, sunDir), 0.);
  water += waterBright * (pow(aside, 6.) * .35 + pow(aside, 40.) * .25) * exp(-sunk * .045);
  return water * lit;
#else
  float depth = max(waterLevel - cameraPosition.y, 0.);
  vec3 color = mix(waterDeep, waterMid, smoothstep(-.75, .15, d.y));
  float up = max(d.y, 0.);
  color = mix(color, waterBright, up * up * .8);
  color *= exp(-depth * vec3(.028, .013, .008));
  float toward = max(dot(d, sunDir), 0.);
  color += waterBright * pow(toward, 5.) * .45 * exp(-depth * .03);
  return color * waterLight();
#endif
}

/** 水を通して見た物の色。距離とともに赤から先に失われ、水の色に溶ける */
vec3 applyWater(vec3 color, vec3 worldPosition) {
  vec3 d = worldPosition - cameraPosition;
  float l = length(d);
  float depth = max(waterLevel - worldPosition.y, 0.);
#if defined(STYLE) && STYLE == 3
  color *= exp(-(l * .006 + depth * .01) * vec3(6., 1.3, .7));
#else
  color *= exp(-(l * .006 + depth * .01) * vec3(2.6, .9, .55));
#endif
  return mix(color, waterColor(d / l), 1. - exp(-pow(l * .0105, 1.3)));
}

#if defined(STYLE) && STYLE == 3
uniform vec2 swellLens;
/** 水面の大きなうねり 2 つ。xy: 届いた光が水面に入った所へのずれ, z: 光の集まり (-1〜1) */
vec3 surfaceLens(vec2 p) {
  const vec2 a = vec2(${SWELLS[0].kx}., ${SWELLS[0].kz}.), b = vec2(${SWELLS[2].kx}., ${SWELLS[2].kz}.);
  float u = dot(p, a) * ${(Math.PI * 2) / PATTERN_PERIOD} + swellLens.x;
  float v = dot(p, b) * ${(Math.PI * 2) / PATTERN_PERIOD} + swellLens.y;
  // 水に入った光は面の傾きの側へ曲がるので、入った所は傾きと逆の側にある
  return vec3(-(normalize(a) * (cos(u) * 1.35) + normalize(b) * (cos(v) * 1.2)), .6 * sin(u) + .4 * sin(v));
}
#endif

/** 水中の物に落ちる光の網目の明るさ (0〜1 と少し) */
float caustic(vec3 p) {
  float depth = -p.y;
  if (depth <= 0.) return 0.;
  vec2 q = p.xz - sunDir.xz * (p.y / max(sunDir.y, .35));
#if defined(STYLE) && STYLE == 3
  vec3 lens = surfaceLens(q);
  q += lens.xy * min(depth, 6.) * .5;
#endif
  float a = texture(causticMap, q / 16. + vec2(.019, .027) * waterTime).r;
  float b = texture(causticMap, q / 25.6 - vec2(.023, .014) * waterTime).r;
  float web = min(a, b) * 1.6 + a * b * .9;
#if defined(STYLE) && STYLE == 3
  // 強いと白い砂が白飛びする
  web *= .65 + .3 * lens.z;
#endif
  return web * exp(-depth / 38.) * smoothstep(0., 1.5, depth) * clamp(sunDir.y * 2., .15, 1.);
}

/** 空中の画素が水面の下の物を映すのは、海面がそこに無いとき (近クリップやカメラが水面の下) だけ。代わりに塗る色 */
vec3 surfaceAhead(vec3 d) {
  vec3 mirrored = skyColor(normalize(vec3(d.x, abs(d.y) + .06, d.z)));
  return mix(waterMid * waterLight() * 1.3, mirrored, .55);
}
bool hiddenBySurface(vec3 p) {
  // しきい値は波の谷より下。浅くすると、空から見た海面まで塗りつぶす。uniform を渡さないシェーダーは SEE_THROUGH_LEVEL
  return cameraPosition.y < waterLevel + 3. && p.y < -max(waveReach, ${SEE_THROUGH_LEVEL});
}

/** 水中かどうかは worldPosition の画素ごとに決め、空気中のもやの距離と向きは hazeAt で決める */
vec3 applyFog(vec3 color, vec3 worldPosition, vec3 hazeAt) {
  if (underwaterPixel(worldPosition)) return applyWater(color, worldPosition);
  if (hiddenBySurface(worldPosition)) return surfaceAhead(normalize(worldPosition - cameraPosition));
  vec3 d = hazeAt - cameraPosition;
  float l = length(d);
  d /= l;
  float f = 1. - exp(-pow(l * fogParams.x, 1.35) * 1.5);
#if defined(STYLE) && STYLE == 1
  // 霧は段で濃くなり、遠くの山の形を残す
  f = (floor(f * 4.) + smoothstep(.42, .58, fract(f * 4.))) * .25;
  // 見える範囲の端では空の色まで溶かして、チャンクの出現を隠す
  f = mix(f * .82, 1., smoothstep(18000., 27000., l));
#endif
  color = mix(color, skyColor(normalize(vec3(d.x, max(d.y, fogParams.y), d.z))), f);
  if (mist.x > 0.) color = mix(color, mistColor(d), mistAmount(cameraPosition, d, l));
  // 遠くでの白さを空と同じ cameraCloud にして、水平線に段を作らない
  return mix(color, cloudFogColor, cameraCloud * (1. - exp(-l * .012)));
}

vec3 applyFog(vec3 color, vec3 worldPosition) {
  return applyFog(color, worldPosition, worldPosition);
}

/** 光源の向きにある雲の濃さ (0〜1)。影の濃さは掛けていない */
float cloudCover(vec3 worldPosition) {
  // 雲の代表の高さ (1000m) まで光源の向きにたどる
  float height = 1000. - worldPosition.y;
  vec2 p = worldPosition.xz + sunDir.xz * (max(height, 0.) / max(sunDir.y, .25));
  float shade = textureLod(cloudShadowMap, (p - cloudShadowFrame.xy) * cloudShadowFrame.z, 0.).r;
  // 雲が薄れるのと同じ距離で消す。地図 (SHADOW.size) はその先まで焼いてあるので、焼き直しで影が現れない
  float fade = 1. - smoothstep(9000., 11500., distance(worldPosition.xz, cameraPosition.xz));
  return shade * fade * smoothstep(0., 300., height);
}

/** 雲が落とす影の濃さ (0〜1)。直接光に 1 - cloudShadow(p) をかけて使う。雲は光を少し通すので cloudCover より薄い */
float cloudShadow(vec3 worldPosition) {
  return cloudCover(worldPosition) * cloudShadowFrame.w;
}
`;
