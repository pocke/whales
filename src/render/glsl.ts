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

float hash2(ivec2 p) {
  uint n = uint(p.x) * 1597334677u ^ uint(p.y) * 3812015801u;
  n = (n ^ (n >> 15)) * 2246822519u;
  n ^= n >> 13;
  n *= 3266489917u;
  n ^= n >> 16;
  return float(n >> 8) / 16777215.;
}
float hash3(ivec3 p) { return hash2(ivec2(p.x + p.z * 7919, p.y + p.z * 104729)); }
float noise3(vec3 x) {
  ivec3 i = ivec3(floor(x));
  vec3 f = fract(x);
  f = f * f * (3. - 2. * f);
  return mix(
    mix(mix(hash3(i), hash3(i + ivec3(1, 0, 0)), f.x), mix(hash3(i + ivec3(0, 1, 0)), hash3(i + ivec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash3(i + ivec3(0, 0, 1)), hash3(i + ivec3(1, 0, 1)), f.x), mix(hash3(i + ivec3(0, 1, 1)), hash3(i + ivec3(1, 1, 1)), f.x), f.y),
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

vec3 applyFog(vec3 color, vec3 worldPosition) {
  vec3 d = worldPosition - cameraPosition;
  float l = length(d);
  d /= l;
  float f = 1. - exp(-pow(l * fogParams.x, 1.35) * 1.5);
  color = mix(color, skyColor(normalize(vec3(d.x, max(d.y, fogParams.y), d.z))), f);
  if (mist.x > 0.) color = mix(color, mistColor(d), mistAmount(cameraPosition, d, l));
  // 遠くでの白さを空と同じ cameraCloud にして、水平線に段を作らない
  return mix(color, cloudFogColor, cameraCloud * (1. - exp(-l * .012)));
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
