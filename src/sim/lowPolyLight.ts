import type { daylight, Rgb } from './timeLight';

/** ローポリの光と影の色。[昼, 朝, 夕, 夜] */
const SUN: Rgb[] = [[1, 0.9, 0.62], [1, 0.6, 0.45], [1, 0.45, 0.16], [0.2, 0.42, 1]];
const SHADOW: Rgb[] = [[0.26, 0.38, 0.72], [0.55, 0.34, 0.8], [0.66, 0.2, 0.62], [0.12, 0.17, 0.72]];

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

/** 日と月の光は強さを保ったまま色味を差し替え、影の側は時刻ごとの色に置き換える */
export function lowPolyLight(light: ReturnType<typeof daylight>): ReturnType<typeof daylight> {
  const [day, dawn, evening, night] = [0, 1, 2, 3] as const;
  const at = (colors: Rgb[]) =>
    mix(mix(colors[day], mix(colors[evening], colors[dawn], light.morning), light.dusk), colors[night], light.night);
  const strength = Math.max(...light.lightColor);
  const sun = at(SUN);
  const top = Math.max(...sun);
  return {
    ...light,
    lightColor: sun.map((v) => (v / top) * strength) as Rgb,
    ambientColor: at(SHADOW),
  };
}
