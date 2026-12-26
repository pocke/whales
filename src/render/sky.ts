import * as THREE from 'three';
import { cloudSpaceOffset } from '../sim/clouds';
import type { Herd } from '../sim/herd';
import { smoothstep } from '../sim/math';
import { SEA_LEVEL } from '../sim/terrain';
import { moonPhase, skimStrength, TRAIL_LIFE } from '../sim/nightSky';
import { lowPolyLight } from '../sim/lowPolyLight';
import { overcastAt, rainAt, rainbowStrength, weatherLight } from '../sim/weather';
import { CELESTIAL_POLE, daylight, starAngle } from '../sim/timeLight';
import { cloudDensityAt, type World } from '../sim/world';
import { sharedCloudShadow } from './cloudShadow';
import { COMMON } from './glsl';
import { applyDaylight, FULL_SCREEN_VERTEX, fullScreenTriangle, SEA_GLOW_SPOTS, shader, type Lighting } from './material';
import { createMeteors } from './meteors';
import { noiseTexture } from './noiseTexture';
import { createRain } from './rain';
import { skyBakeSource } from './skyBake';
import { styleDefines, type StyleId } from './style';

/** 空を焼き直すまでの時刻の差 (時間)。0.004 時間は実時間の 0.2 秒 */
const REBAKE_HOURS = 0.004;

const fragmentShader = /* glsl */ `
${COMMON}
uniform vec3 trueSun, moonDir, sunDiscColor;
uniform float night, moonStrength, twinkleTime, moonAngle, overcast, rainbow;
uniform float sunVeil;
uniform vec2 deckDrift;
uniform mat3 starRotation;
uniform vec4 aurora;
precision highp sampler3D;
uniform sampler3D noiseMap;
in vec3 vDir;
out vec4 outColor;

/** 立方体の面を格子に分け、ます目ごとに星を 1 つまで置く */
vec3 stars(vec3 d, float pixel) {
  vec3 a = abs(d);
  int face = a.x > a.y && a.x > a.z ? 0 : a.y > a.z ? 1 : 2;
  vec3 v = face == 0 ? d.yzx : face == 1 ? d.zxy : d;
  float cells = STYLE == 3 ? 110. : STYLE == 2 ? 36. : STYLE == 1 ? 30. : 48.;
  vec2 p = (v.xy / abs(v.z) * .5 + .5) * cells;
  ivec2 cell = ivec2(floor(p));
  ivec3 key = ivec3(cell, face * 2 + (v.z > 0. ? 1 : 0));
  float chance = hash3(key);
  if (chance > (STYLE == 3 ? .16 : .13)) return vec3(0.);
  float h = hash3(key + 17), h2 = hash3(key + 41);
  // ます目の端で切れないように、中心を内側に寄せる
  vec2 offset = (fract(p) - .5 - (vec2(h, h2) - .5) * .5) * 2. / cells;
  float twinkle = .78 + .22 * sin(twinkleTime * (1.5 + 3. * h) + 40. * h2);
  float dist = length(offset);
#if STYLE == 0
  float big = step(.72, hash3(key + 73));
  float radius = max((.0026 + .0022 * h) * (1. + big * 1.3), pixel * 1.1);
  float shape = 1. - smoothstep(radius * .45, radius, dist);
  // 光条はます目の端までの長さで止める
  vec2 q = abs(offset) / min(radius * 3.2, .01);
  shape = max(shape, big * (1. - smoothstep(.2, 1., sqrt(q.x) + sqrt(q.y))) * .9);
  return mix(vec3(1., .86, .5), vec3(.85, .93, 1.), h) * shape * twinkle * (.6 + .5 * h);
#elif STYLE == 1
  float radius = max(.005 + .007 * h * h, pixel * 1.4);
  vec2 q = abs(offset);
  float shape = 1. - smoothstep(radius - pixel, radius, q.x + q.y);
  return mix(vec3(1., .9, .62), vec3(.75, .9, 1.), step(.5, h2)) * shape * twinkle * (.6 + .5 * h);
#elif STYLE == 2
  float radius = max(.006 + .007 * h * h, pixel * 2.);
  float bleed = noise3(d * 260.) - .5;
  float t = dist / radius + bleed * .7;
  float shape = (1. - smoothstep(.25, .65, t)) * .8 + exp(-t * t * 1.6) * .3;
  return mix(vec3(1., .93, .75), vec3(.82, .9, 1.), h2) * shape * mix(1., twinkle, .5) * (.7 + .5 * h);
#else
  float radius = max(.0009 + .0006 * h, pixel * .8);
  float shape = 1. - smoothstep(radius * .2, radius, dist);
  float brightness = .12 + 2.2 * pow(h2, 7.);
  return mix(vec3(1., .82, .66), vec3(.72, .82, 1.), h) * shape * brightness * mix(1., twinkle, .6);
#endif
}

#if STYLE == 0
/** 手描きの風。長い尾の先が渦を巻く線を、空の決まった向きに置いてゆっくり流す */
float curls(vec3 d, float pixel) {
  float line = 0.;
  for (int i = 0; i < 5; i++) {
    float turn = float(i) * 1.33 + twinkleTime * .006;
    float high = .09 + .07 * fract(float(i) * .618);
    vec3 center = normalize(vec3(cos(turn), high, sin(turn)));
    if (dot(d, center) < .96) continue;
    vec3 right = normalize(vec3(-center.z, 0., center.x));
    vec2 q = vec2(dot(d, right), dot(d, cross(right, center))) / (.03 + .012 * fract(float(i) * .37));
    if (i % 2 == 1) q.x = -q.x;
    float width = max(.055, pixel / .035);
    float r = length(q);
    float angle = atan(q.y, q.x) / 6.2831853 + .25;
    float spiral = abs(fract((r / .42) - fract(angle)) - .5) * .42;
    float coil = (1. - smoothstep(width * .5, width, spiral)) * (1. - smoothstep(.92, 1.02, r)) * step(.16, r);
    float tail = abs(q.y + 1. - sin(q.x * 1.3) * .12 * (1. - smoothstep(-1.5, 0., q.x)));
    float trail = (1. - smoothstep(width * .5, width, tail)) * step(q.x, 0.) * smoothstep(-4.5, -2.5, q.x);
    line = max(line, max(coil, trail));
  }
  return line;
}
#endif

/** noise3 と同じ座標で、焼いてあるノイズを引く。空の全面で何度も計算すると重いので */
vec4 baked(vec3 p) {
  return textureLod(noiseMap, p / 8., 0.);
}

/** 天の川。帯の濃いところには、星にならない細かい光の粒も散らす */
vec3 milkyWay(vec3 s) {
  float across = dot(s, normalize(vec3(.3, .5, .8)));
  float band = exp(-pow(across * (STYLE == 2 ? 3.6 : 4.5), 2.));
  if (band < .02) return vec3(0.);
  float cloud = baked(s * 8. + 3.).r * .67 + baked(s * 23.).g * .33;
  float dust = smoothstep(.42, .62, baked(s * 17.).b) * exp(-pow(across * 11., 2.));
  float glow = band * smoothstep(.28, .72, cloud) * (1. - .7 * dust);
#if STYLE == 3
  return vec3(.022, .026, .046) * glow + vec3(.012, .009, .008) * glow * smoothstep(.6, 1., glow);
#elif STYLE == 1
  return vec3(.045, .065, .15) * floor(glow * 4. + .5) / 4.;
#elif STYLE == 2
  return vec3(.075, .075, .15) * smoothstep(.05, .5, glow + (noise3(s * 40.) - .5) * .2);
#else
  return vec3(.05, .07, .17) * glow + vec3(.05, .03, .09) * glow * glow;
#endif
}

/** 星にならないほど暗い星。満天の星の奥行きになる */
float faintStars(vec3 d, float pixel) {
  vec3 p = d * (STYLE == 3 ? 260. : 130.);
  ivec3 cell = ivec3(floor(p));
  if (hash3(cell) > .045) return 0.;
  float radius = max(.16, pixel * (STYLE == 3 ? 260. : 130.));
  return (1. - smoothstep(radius * .3, radius, length(fract(p) - .5))) * (.3 + .7 * hash3(cell + 9));
}

vec4 moon(vec3 d, float pixel) {
  float size = STYLE == 3 ? .017 : .03;
  if (dot(d, moonDir) < .99) return vec4(0.);
  vec3 right = normalize(cross(moonDir, vec3(0., 1., 0.)));
  vec2 p = vec2(dot(d, right), dot(d, cross(right, moonDir))) / size;
  float edge = max(pixel / size, STYLE == 2 ? .16 : .03);
  // 球に横から光を当てた形で欠けさせる
  float wobble = STYLE == 2 ? (noise3(vec3(p * 4., 1.)) - .5) * .2 : 0.;
  vec3 n = vec3(p, sqrt(max(0., 1. - dot(p, p))));
  float toward = dot(n, vec3(sin(moonAngle), 0., -cos(moonAngle)));
  float lit = smoothstep(-edge - .02, edge + .02, toward + wobble * .5);
#if STYLE == 1
  // 八角形を、明るい面と暗い面に分ける
  vec2 q = abs(p);
  float r = max(max(q.x, q.y), (q.x + q.y) * .7071);
  float disc = 1. - smoothstep(1. - edge, 1., r);
  vec3 color = vec3(.92, .94, .86) * (p.x + p.y * .6 > .25 ? 1. : .8);
  return vec4(color, disc * mix(.14, 1., lit));
#elif STYLE == 3
  float disc = 1. - smoothstep(1. - edge, 1., length(p));
  float sea = fbm3(vec3(p * 2.1, 3.), 4);
  vec3 color = vec3(1.5, 1.55, 1.65) * mix(.55, 1., smoothstep(.38, .62, sea)) * (1. - .18 * dot(p, p));
  return vec4(color, disc * mix(.045, 1., lit));
#else
  float disc = 1. - smoothstep(1. - edge, 1., length(p) + wobble);
  return vec4(vec3(1., .93, .68) * 1.05, disc * mix(.14, 1., lit));
#endif
}

/** 雨上がりの虹。太陽の反対側を中心にした、半径 42 度の輪 */
vec3 withRainbow(vec3 color, vec3 d) {
  float fromCentre = degrees(acos(clamp(dot(d, -trueSun), -1., 1.)));
  float width = STYLE == 3 ? 2.4 : STYLE == 2 ? 7. : 5.5;
  // 0 が内側の紫、1 が外側の赤
  float u = (fromCentre - 41.) / width + .5;
#if STYLE == 2
  u += (noise3(d * 30.) - .5) * .35;
#endif
  if (u < -.3 || u > 1.3) return color;
  float x = clamp(u, 0., 1.) * 5.;
#if STYLE == 0
  x = mix(floor(min(x, 4.999) * 1.2 + .5) / 1.2, x, .3);
#elif STYLE == 1
  x = floor(min(x, 4.999) + .5);
#endif
  vec3 colors[6] = vec3[6](vec3(.72, .62, .95), vec3(.55, .76, 1.), vec3(.62, .93, .78),
                           vec3(1., .95, .62), vec3(1., .76, .52), vec3(1., .57, .55));
  int i = int(min(x, 4.));
  vec3 band = mix(colors[i], colors[i + 1], clamp(x - float(i), 0., 1.));
  float soft = STYLE == 1 ? .02 : STYLE == 0 ? .08 : .3;
  float alpha = smoothstep(-soft, soft, u) * (1. - smoothstep(1. - soft, 1. + soft, u));
  float strength = STYLE == 3 ? .25 : STYLE == 2 ? .45 : .55;
  float fade = rainbow * smoothstep(-.01, .08, d.y);
  return mix(color, lin(band) * (STYLE == 3 ? 1.25 : 1.), alpha * strength * fade);
}

/** 高さの違う面を何枚か重ねて、揺れるカーテンにする。aurora は xy: 方角, z: 明るさ, w: 秒 */
vec3 auroraLight(vec3 d) {
  float fwd = dot(d.xz, aurora.xy);
  if (d.y < .03 || fwd < 0.) return vec3(0.);
  float side = dot(d.xz, vec2(-aurora.y, aurora.x));
  float t = aurora.w;
  vec3 sum = vec3(0.);
  for (int i = 0; i < 10; i++) {
    float level = float(i) / 9.;
    vec2 p = vec2(side, fwd) * (1. + level * .85) / (d.y + .06);
#if STYLE == 1
    float x = floor(p.x * 3.) / 3.;
#else
    float x = p.x;
#endif
#if STYLE == 2
    x += (baked(vec3(p * 1.7, t * .05)).r - .5) * .7;
#endif
    float a = p.y - 4.2 - sin(x * .55 + t * .13) * 1. - sin(x * 1.4 - t * .21) * .4;
    float b = p.y - 7.8 - sin(x * .3 - t * .09 + 2.) * 1.7 - sin(x * 1.1 + t * .17) * .4;
    float soft = STYLE == 2 ? 1.8 : 3.2;
    float curtain = exp(-a * a * soft) + .55 * exp(-b * b * soft * .6);
    float rays = STYLE == 3
      ? .3 + .7 * baked(vec3(x * 7., t * .35, 1.)).b
      : .66 + .34 * sin(x * 6. + sin(x * 2. + t * .4) * 3.);
    vec3 hue = mix(vec3(.06, .85, .42), vec3(.42, .14, .72), smoothstep(.2, 1., level));
    sum += hue * curtain * rays * (1. - level * .72) * smoothstep(0., .12, level + .06);
  }
  float reach = (1. - smoothstep(5., 13., abs(side) / (d.y + .06))) * smoothstep(.03, .1, d.y) * smoothstep(0., .25, fwd);
  return sum * reach * aurora.z * (STYLE == 3 ? .13 : .22);
}

#if STYLE == 1
/** 方角と高さの升目を半分ずつずらした三角形で、d を含む面の中心の向き */
vec3 skyFacet(vec3 d, out float shade) {
  const float columns = 22., rows = .15;
  vec2 q = vec2((atan(d.z, d.x) * ${1 / (2 * Math.PI)} + .5) * columns, asin(clamp(d.y, -1., 1.)) / rows);
  // 列の境目ごとに高さをずらして、面の大きさと帯の縁を不揃いにする
  float c = floor(q.x);
  q.y += mix(hash2(ivec2(int(mod(c, columns)), 0)), hash2(ivec2(int(mod(c + 1., columns)), 0)), fract(q.x)) * .7 - .35;
  int row = int(floor(q.y));
  float shift = .5 * float(row & 1);
  float y = fract(q.y), x = fract(q.x - shift);
  float i = floor(q.x - shift);
  vec2 center;
  int part;
  if (x >= y * .5 && x <= 1. - y * .5) {
    center = vec2(.5, 1. / 3.);
    part = 0;
  } else {
    part = x < .5 ? -1 : 1;
    center = vec2(x < .5 ? 0. : 1., 2. / 3.);
  }
  float column = mod(i + shift + center.x, columns);
  // 三角の向きで空の色が段違いにならないように、色を読む高さは帯の中央へ寄せる
  float elevation = (float(row) + .5 + (center.y - .5) * .4) * rows;
  float azimuth = (column / columns - .5) * ${2 * Math.PI};
  shade = hash2(ivec2(int(column * 2. + .5), row * 3 + part));
  return vec3(cos(elevation) * cos(azimuth), sin(elevation), cos(elevation) * sin(azimuth));
}
#endif

void main() {
  vec3 d = normalize(vDir);
  if (underwaterRay(d)) {
    outColor = vec4(waterColor(d), 1);
    return;
  }
  if (cameraPosition.y < waterLevel + 3. && d.y < -.02) {
    outColor = vec4(surfaceAhead(d), 1);
    return;
  }
  float pixel = length(fwidth(d)) * .7;
#if STYLE == 1
  float shade;
  vec3 facet = skyFacet(d, shade);
  vec3 color = skyColor(facet) * (.91 + .18 * shade);
#else
  vec3 color = skyColor(d);
#endif
  float horizon = smoothstep(-.005, .012, d.y);

  if (overcast > 0.) {
    // 雲の模型だけでは空が埋まらないので、奥に一面の雲を敷く。風の向きにゆっくり流れる
#if STYLE == 1
    vec2 deck = facet.xz / (abs(facet.y) + .16);
#else
    vec2 deck = d.xz / (abs(d.y) + .16);
#endif
    vec3 at = vec3(deck * 1.3 - deckDrift, 4.);
    float thick = baked(at).r * .65 + baked(at * 3.1).g * .35;
#if STYLE == 1
    thick = floor(thick * 7.) / 7.;
#endif
    float cover = smoothstep(.36, STYLE == 1 ? .44 : .62, thick) * overcast * smoothstep(.02, .22, d.y);
    color = mix(color, cloudFogColor * mix(.48, .82, smoothstep(.42, .72, thick)), cover * .85);
  }
  float clear = 1. - smoothstep(.1, .6, overcast);
#if STYLE == 0
  if (clear > 0. && d.y < .3) color = mix(color, color * 1.25 + .12, curls(d, pixel) * clear * (1. - .8 * night));
#endif
  if (night > 0.) {
    vec3 s = starRotation * d;
    float visible = night * night * smoothstep(.02, .22, d.y) * clear;
    if (visible > 0.) {
      color += stars(s, pixel) * visible;
      color += vec3(.5, .6, .85) * faintStars(s, pixel) * visible * (STYLE == 3 ? .16 : .22);
      color += milkyWay(s) * visible * smoothstep(.5, 1., night);
    }
  }
  if (aurora.z > 0.) color += auroraLight(d);

  vec4 m = moon(d, pixel);
  color = mix(color, m.rgb, m.a * moonStrength * horizon * (1. - smoothstep(.2, .8, overcast)));

  float toSun = dot(d, trueSun);
#if STYLE == 3
  color += sunDiscColor * smoothstep(.99995, .99998, toSun) * 30. * horizon * (1. - sunVeil);
#elif STYLE == 1
  // 太陽は、明るさの違う 2 枚重ねの六角形
  vec3 side = normalize(cross(trueSun, vec3(0., 1., 0.)));
  vec2 at = vec2(dot(d, side), dot(d, cross(side, trueSun))) / .045;
  vec2 a = abs(at);
  float hex = max(a.x * .866 + a.y * .5, a.y);
  float disc = step(0., toSun) * (1. - smoothstep(1. - pixel / .045, 1., hex));
  color += sunDiscColor * disc * (hex < .6 ? 1.6 : 1.) * horizon * (1. - sunVeil);
#else
  color += sunDiscColor * smoothstep(.9993, .9994, toSun) * 1.2 * horizon * (1. - sunVeil);
#endif
  if (rainbow > 0.) color = withRainbow(color, d);
  if (mist.x > 0.) color = mix(color, mistColor(d), mistAmount(cameraPosition, d, 30000.));
  outColor = vec4(mix(color, cloudFogColor, cameraCloud), 1);
}`;

/** 霧の海面での濃さ (1/m) と、薄れる高さ */
const MIST = { density: 1 / 420, height: 100 };

/** 海に触れた跡と、低く飛ぶクジラの下を lighting.seaGlow に並べる */
function writeSeaGlow(lighting: Lighting, state: World, herd: Herd, eye: { x: number; z: number }) {
  const { origin } = state;
  let count = 0;
  const add = (x: number, z: number, radius: number, strength: number) => {
    // 遠くの点はシェーダーが光らせないので、枠を使わない
    if (count < SEA_GLOW_SPOTS && Math.hypot(x - eye.x, z - eye.z) < 1600) {
      lighting.seaGlow.value[count++]!.set(x, z, radius, strength);
    }
  };
  // 低く泳ぐクジラの下は、高いほど広くぼんやり光る
  const under = (x: number, z: number, altitude: number, opacity: number) => {
    const low = skimStrength(altitude);
    if (low > 0) add(x, z, 13 + Math.max(0, altitude) * 1.2, low * opacity * 0.6);
  };
  const { position } = state.whale;
  under(position.x, position.z, position.y - SEA_LEVEL, 1);
  // 枠が足りないときに、他のクジラの跡から落ちる順に並べる
  const wake = (others: boolean) => {
    for (const point of state.sky.trail) {
      if (!!point.other !== others) continue;
      add(point.x - origin.x, point.z - origin.z, 11 + point.age * 2, point.strength * (1 - point.age / TRAIL_LIFE));
    }
  };
  wake(false);
  for (const pod of herd.pods) {
    for (const whale of pod.whales) {
      const altitude = whale.position.y - SEA_LEVEL;
      under(whale.position.x - origin.x, whale.position.z - origin.z, altitude, whale.opacity);
    }
  }
  wake(true);
  lighting.seaGlowCount.value = count;

  const spots = lighting.seaGlow.value;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < count; i++) {
    const { x, y, z: radius } = spots[i]!;
    minX = Math.min(minX, x - radius);
    maxX = Math.max(maxX, x + radius);
    minZ = Math.min(minZ, y - radius);
    maxZ = Math.max(maxZ, y + radius);
  }
  if (count > 0) {
    lighting.seaGlowBounds.value.set((minX + maxX) / 2, (minZ + maxZ) / 2, Math.hypot(maxX - minX, maxZ - minZ) / 2);
  } else lighting.seaGlowBounds.value.set(0, 0, 0);
}

/** 空の描画と、時刻と天気から決まる光 (lighting) の更新を受け持つ */
export function createSky(lighting: Lighting, style: StyleId) {
  const realistic = style === 'realistic';
  const bake = skyBakeSource(style);
  const target = new THREE.WebGLRenderTarget(bake.size.width, bake.size.height, {
    type: THREE.HalfFloatType,
    wrapS: THREE.RepeatWrapping,
    depthBuffer: false,
  });
  lighting.skyTex.value = target.texture;

  const shared = {
    trueSun: { value: new THREE.Vector3() },
    moonDir: { value: new THREE.Vector3() },
    night: { value: 0 },
    overcast: { value: 0 },
  };
  const baking = {
    ...shared,
    dusk: { value: 0 },
    morning: { value: 0 },
    elevation: { value: 0 },
  };
  const bakeScene = new THREE.Scene().add(
    fullScreenTriangle(
      shader({
        uniforms: baking,
        defines: bake.defines,
        depthTest: false,
        depthWrite: false,
        vertexShader: FULL_SCREEN_VERTEX,
        fragmentShader: bake.fragmentShader,
      }),
    ),
  );
  const bakeCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const view = {
    ...shared,
    sunDiscColor: { value: new THREE.Color() },
    moonStrength: { value: 0 },
    twinkleTime: { value: 0 },
    starRotation: { value: new THREE.Matrix3() },
    moonAngle: { value: 0 },
    deckDrift: { value: new THREE.Vector2() },
    rainbow: { value: 0 },
    aurora: { value: new THREE.Vector4() },
    noiseMap: { value: noiseTexture() },
  };
  const sky = fullScreenTriangle(
    shader({
      uniforms: { ...lighting, ...view },
      defines: styleDefines(style),
      depthWrite: false,
      vertexShader: /* glsl */ `
        out vec3 vDir;
        void main() {
          // [2].xy は、選択画面で画面の中心をずらしたときに 0 でなくなる
          vec3 ray = vec3((position.xy + projectionMatrix[2].xy) / vec2(projectionMatrix[0][0], projectionMatrix[1][1]), -1.);
          vDir = transpose(mat3(viewMatrix)) * ray;
          #ifdef USE_REVERSED_DEPTH_BUFFER
          gl_Position = vec4(position.xy, 0., 1.);
          #else
          gl_Position = vec4(position.xy, 1., 1.);
          #endif
        }`,
      fragmentShader,
    }),
  );
  // 地形と海の後に最も奥の深度で描いて、隠れる画素の計算を省く
  // 不透明な雲 (renderOrder 1 以上) は alpha を大きい方で残すので、空が先に alpha を 1 にしておく
  sky.renderOrder = 0.5;
  const meteors = createMeteors(style);
  const rain = createRain(lighting, style);
  const object = new THREE.Group().add(sky, meteors.object);
  // 写実の雲は場面の後から重ねるので、雨は雲の合成の後に描く
  const overlay = realistic ? new THREE.Scene().add(rain.object) : null;
  if (!overlay) object.add(rain.object);
  const fogBase = lighting.fogParams.value.x;

  const pole = new THREE.Vector3(CELESTIAL_POLE.x, CELESTIAL_POLE.y, CELESTIAL_POLE.z);
  const rotation = new THREE.Matrix4();
  let world: World;
  let herd: Herd;
  let bakedHour = NaN;
  let bakedOvercast = NaN;
  let listening = false;

  return {
    object,
    overlay: overlay && { scene: overlay, depth: rain.sceneDepth },
    passes: () => [{ object: bakeScene, target }],
    /** renderer の warmUp に渡す、天気と夜の効果を 1 回ずつ描くメッシュ */
    warmUpTargets: () => [meteors.warmUpTarget(), ...rain.warmUpTargets()],
    update(state: World, others: Herd) {
      world = state;
      herd = others;
    },
    prepare(renderer: THREE.WebGLRenderer, camera: THREE.Camera) {
      const { hour } = world.clock;
      const { weather, sky: night } = world;
      const altitude = camera.position.y;
      const overcast = overcastAt(weather.overcast, altitude);
      const clearLight = daylight(hour, realistic);
      const light = weatherLight(style === 'lowPoly' ? lowPolyLight(clearLight) : clearLight, overcast);
      applyDaylight(lighting, light);
      const raining = rainAt(weather.rain, altitude);
      lighting.fogParams.value.x = fogBase * (1 + (realistic ? 2.2 : 1.2) * raining);
      lighting.mist.value.set(weather.fog * MIST.density, 1 / MIST.height);
      lighting.rainRipple.value = raining > 0 ? weather.rain : 0;
      lighting.fogParams.value.y = realistic ? 0.02 + 0.07 * smoothstep((light.sun.y - 0.12) / 0.38) : 0;
      // 写実の雲はレイマーチングが白くするので、霧では重ねない
      lighting.cameraCloud.value = realistic ? 0 : cloudDensityAt(world, camera.position);

      shared.trueSun.value.set(light.sun.x, light.sun.y, light.sun.z);
      shared.moonDir.value.set(light.moon.x, light.moon.y, light.moon.z);
      shared.night.value = light.night;
      baking.dusk.value = light.dusk;
      baking.morning.value = light.morning;
      baking.elevation.value = light.sun.y;
      view.sunDiscColor.value.setRGB(...light.sunDiscColor);
      view.moonStrength.value = 0.25 + 0.75 * light.night;
      view.twinkleTime.value = world.time;
      view.starRotation.value.setFromMatrix4(rotation.makeRotationAxis(pole, starAngle(hour)));
      view.moonAngle.value = moonPhase(world.clock.weatherSeconds) * Math.PI * 2;
      shared.overcast.value = overcast;
      lighting.sunVeil.value = smoothstep((overcast - 0.15) / 0.5);
      // 雲の模様は 8 ごとと 8 / 3.1 ごとに繰り返すので、80 で折り返すと継ぎ目が出ない
      view.deckDrift.value.set((world.clock.weatherSeconds * 0.006) % 80, (world.clock.weatherSeconds * 0.002) % 80);
      view.rainbow.value = rainbowStrength(weather, light.sun.y);
      const { auroraAim, aurora } = night;
      view.aurora.value.set(auroraAim.x, auroraAim.z, aurora, night.time);
      lighting.auroraShine.value.set(auroraAim.x, auroraAim.z, aurora);
      lighting.seaDarkness.value = light.night;
      if (light.night > 0) writeSeaGlow(lighting, world, herd, camera.position);
      // 流れ星は別のメッシュなので、空のシェーダーが星を隠すのと同じだけ弱める
      const veiled =
        smoothstep((overcast - 0.1) / 0.5) +
        lighting.cameraCloud.value +
        weather.fog * (1 - smoothstep((altitude - 100) / 300));
      meteors.update(night.meteors, smoothstep((light.night - 0.5) / 0.4) * Math.max(0, 1 - veiled));

      const offset = cloudSpaceOffset(world.origin, world.clock.weatherSeconds);
      const x = camera.position.x + offset.x;
      const z = camera.position.z + offset.z;
      // 水中のカメラには雨粒を描かない
      rain.update(camera.position.y < SEA_LEVEL ? 0 : raining, camera, world.time, world.origin, offset);
      const shadow = sharedCloudShadow(world.clouds);
      shadow.update(x, z);
      lighting.cloudShadowMap.value = shadow.texture;
      lighting.cloudShadowFrame.value.set(
        shadow.center.x - shadow.size / 2 - offset.x,
        shadow.center.z - shadow.size / 2 - offset.z,
        1 / shadow.size,
        light.shadow,
      );

      if (!listening) {
        listening = true;
        renderer.domElement.addEventListener('webglcontextrestored', () => (bakedHour = NaN));
      }
      const apart = Math.abs(hour - bakedHour);
      if (!(Math.min(apart, 24 - apart) < REBAKE_HOURS) || !(Math.abs(overcast - bakedOvercast) < 0.01)) {
        bakedHour = hour;
        bakedOvercast = overcast;
        const current = renderer.getRenderTarget();
        renderer.setRenderTarget(target);
        renderer.render(bakeScene, bakeCamera);
        renderer.setRenderTarget(current);
      }
    },
  };
}
