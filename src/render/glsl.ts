export const COMMON = /* glsl */ `
uniform vec3 sunDir, sunColor, ambientColor;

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

vec3 skyColor(vec3 d) {
  float k = pow(clamp(d.y, 0., 1.), .55);
  vec3 horizon = vec3(.80, .94, .97), middle = vec3(.45, .78, .95), zenith = vec3(.16, .47, .83);
  vec3 g = k < .45 ? mix(horizon, middle, smoothstep(0., 1., k / .45)) : mix(middle, zenith, smoothstep(0., 1., (k - .45) / .55));
  float m = max(0., dot(d, sunDir));
  return lin(g) + lin(vec3(1., .97, .8)) * (pow(m, 12.) * .12 + pow(m, 90.) * .25);
}

vec3 applyFog(vec3 color, vec3 worldPosition) {
  vec3 d = worldPosition - cameraPosition;
  float l = length(d);
  d /= l;
  float f = 1. - exp(-pow(l / 12000., 1.35) * 1.5);
  return mix(color, skyColor(normalize(vec3(d.x, max(d.y, .015), d.z))), f);
}
`;
