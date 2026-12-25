import type { Vec3 } from './flight';
import { smoothstep } from './math';

export type Rgb = [number, number, number];

const RADIANS = Math.PI / 180;
const LATITUDE = 35 * RADIANS;

/** x が東、y が上、z が南 */
function celestial(hourAngle: number, declination: number): Vec3 {
  const east = -Math.cos(declination) * Math.sin(hourAngle);
  const north =
    Math.cos(LATITUDE) * Math.sin(declination) - Math.sin(LATITUDE) * Math.cos(declination) * Math.cos(hourAngle);
  const up =
    Math.sin(LATITUDE) * Math.sin(declination) + Math.cos(LATITUDE) * Math.cos(declination) * Math.cos(hourAngle);
  return { x: east, y: up, z: -north };
}

const hourAngle = (hour: number) => (hour - 12) * 15 * RADIANS;

export const sunDirection = (hour: number) => celestial(hourAngle(hour), 10 * RADIANS);

/** 夜の間ずっと空にあるように、太陽のほぼ反対側に置く */
export const moonDirection = (hour: number) => celestial(hourAngle(hour) + 168 * RADIANS, 8 * RADIANS);

/** 太陽の高さ (sin) ごとの色。高さの昇順に並べる */
type Keys = [number, Rgb][];

function sample(keys: Keys, x: number): Rgb {
  let i = 0;
  while (i < keys.length - 2 && x > keys[i + 1]![0]) i++;
  const [from, a] = keys[i]!;
  const [to, b] = keys[i + 1]!;
  return mixRgb(a, b, smoothstep((x - from) / (to - from)));
}

const mixRgb = (a: Rgb, b: Rgb, t: number): Rgb => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

const scale = (a: Rgb, s: number): Rgb => [a[0] * s, a[1] * s, a[2] * s];

interface Palette {
  morningSun: Keys;
  eveningSun: Keys;
  morningAmbient: Keys;
  eveningAmbient: Keys;
  moon: Rgb;
}

const PAINTED: Palette = {
  morningSun: [
    [0, [0.95, 0.56, 0.42]],
    [0.15, [0.98, 0.74, 0.52]],
    [0.5, [0.92, 0.86, 0.72]],
  ],
  eveningSun: [
    [0, [0.95, 0.42, 0.22]],
    [0.15, [1.0, 0.6, 0.3]],
    [0.5, [0.92, 0.86, 0.72]],
  ],
  morningAmbient: [
    [-0.25, [0.1, 0.15, 0.32]],
    [-0.06, [0.24, 0.24, 0.44]],
    [0.08, [0.36, 0.34, 0.46]],
    [0.5, [0.3, 0.4, 0.52]],
  ],
  eveningAmbient: [
    [-0.25, [0.1, 0.15, 0.32]],
    [-0.06, [0.25, 0.21, 0.42]],
    [0.08, [0.38, 0.29, 0.44]],
    [0.5, [0.3, 0.4, 0.52]],
  ],
  moon: [0.16, 0.24, 0.42],
};

// 写実はトーンマッピングする前提の明るさ
const REALISTIC: Palette = {
  morningSun: [
    [0, [2.0, 1.0, 0.55]],
    [0.15, [2.8, 1.8, 1.0]],
    [0.5, [3.3, 3.1, 2.8]],
  ],
  eveningSun: [
    [0, [2.2, 0.75, 0.24]],
    [0.15, [2.8, 1.35, 0.5]],
    [0.5, [3.3, 3.1, 2.8]],
  ],
  morningAmbient: [
    [-0.25, [0.17, 0.26, 0.56]],
    [-0.06, [0.36, 0.38, 0.7]],
    [0.08, [0.3, 0.32, 0.46]],
    [0.5, [0.42, 0.55, 0.78]],
  ],
  eveningAmbient: [
    [-0.25, [0.17, 0.26, 0.56]],
    [-0.06, [0.38, 0.4, 0.74]],
    [0.08, [0.4, 0.37, 0.52]],
    [0.5, [0.42, 0.55, 0.78]],
  ],
  moon: [0.17, 0.27, 0.52],
};

const DISC: Keys = [
  [-0.05, [1.6, 0.4, 0.12]],
  [0.1, [1.5, 0.82, 0.38]],
  [0.5, [1.15, 1.05, 0.88]],
];

export function daylight(hour: number, realistic: boolean) {
  const palette = realistic ? REALISTIC : PAINTED;
  const sun = sunDirection(hour);
  const moon = moonDirection(hour);
  const elevation = sun.y;
  // 6 時で 1、18 時で 0。昼と夜中は低い太陽の色を使わないので中間でよい
  const morning = 0.5 + 0.5 * Math.sin((hour / 24) * Math.PI * 2);
  const sunColor = mixRgb(sample(palette.eveningSun, elevation), sample(palette.morningSun, elevation), morning);
  const sunPower = smoothstep((elevation + 0.02) / 0.17);
  const moonPower = smoothstep((-0.04 - elevation) / 0.1) * smoothstep(moon.y / 0.15);
  // どちらの色も 0 になる高さで、光の向きを太陽から月へ切り替える
  const byMoon = elevation < -0.03;
  const source = byMoon ? moon : sun;
  const y = Math.max(source.y, 0.04);
  const length = Math.hypot(source.x, y, source.z);
  return {
    sun,
    moon,
    lightDirection: { x: source.x / length, y: y / length, z: source.z / length },
    lightColor: byMoon ? scale(palette.moon, moonPower) : scale(sunColor, sunPower),
    ambientColor: mixRgb(
      sample(palette.eveningAmbient, elevation),
      sample(palette.morningAmbient, elevation),
      morning,
    ),
    sunDiscColor: sample(DISC, elevation),
    morning,
    /** 朝焼けと夕焼けの濃さ。太陽が高いと 0、地平線で 1 */
    dusk: smoothstep((0.45 - elevation) / 0.4),
    night: smoothstep((0.06 - elevation) / 0.26),
    /** 雲の影の濃さ */
    shadow: byMoon ? 0.5 * moonPower : 0.7 * smoothstep((elevation - 0.02) / 0.2),
  };
}

/** 天の北極の向き */
export const CELESTIAL_POLE: Vec3 = { x: 0, y: Math.sin(LATITUDE), z: -Math.cos(LATITUDE) };

/** 世界の向きを星の座標へ移すときに、天の北極まわりに回す角度 */
export const starAngle = (hour: number) => hourAngle(hour);
