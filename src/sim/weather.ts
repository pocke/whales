import { clamp, smoothstep } from './math';
import { hash01 } from './random';
import type { daylight, Rgb } from './timeLight';

export const WEATHER_KINDS = ['clear', 'cloudy', 'rain', 'fog'] as const;
export type WeatherKind = (typeof WEATHER_KINDS)[number];
export type WeatherMode = 'auto' | WeatherKind;

export interface Conditions {
  /** CloudField.amount に入れる雲の量 */
  cloudAmount: number;
  /** 空が覆われて日が陰る度合い (0〜1) */
  overcast: number;
  rain: number;
  fog: number;
}

export const CONDITIONS: Record<WeatherKind, Conditions> = {
  clear: { cloudAmount: 1, overcast: 0, rain: 0, fog: 0 },
  cloudy: { cloudAmount: 1.45, overcast: 0.6, rain: 0, fog: 0 },
  rain: { cloudAmount: 1.6, overcast: 0.9, rain: 1, fog: 0 },
  fog: { cloudAmount: 1, overcast: 0.35, rain: 0, fog: 1 },
};

/** 自動の天気が 1 つ続く長さ。世界の風の時計 (weatherSeconds) で数える */
export const SPELL_SECONDS = 270;
/** 自動の天気が変わりきる秒数と、選び直したときの秒数 */
const DRIFT_SECONDS = 60;
const CHOSEN_SECONDS = 10;
/** 雨がやんでから虹の出る湿り気が消えるまでの秒数 */
const DRY_SECONDS = 150;

const draw = (spell: number, seed: number): WeatherKind => {
  if (spell <= 0) return 'clear';
  const chance = hash01(spell, 17 + seed * 101);
  return chance < 0.48 ? 'clear' : chance < 0.68 ? 'cloudy' : chance < 0.86 ? 'rain' : 'fog';
};

export function forecast(weatherSeconds: number, seed: number): WeatherKind {
  const spell = Math.floor(weatherSeconds / SPELL_SECONDS);
  if (draw(spell - 1, seed) === 'rain' && hash01(spell, 29 + seed * 101) < 0.7) return 'clear';
  return draw(spell, seed);
}

export interface Weather extends Conditions {
  /** 設定画面で選んだ天気 */
  setting: WeatherMode;
  /** デバッグで指定した天気。null なら setting に従う */
  override: WeatherMode | null;
  /** 雨の名残り (0〜1) */
  wet: number;
  started: boolean;
  /** 自動の天気の並びを決める値 */
  seed: number;
  /** 前のステップの weatherSeconds */
  seconds: number;
}

export const createWeather = (seed = 0): Weather => ({
  seed,
  seconds: 0,
  ...CONDITIONS.clear,
  setting: 'auto',
  override: null,
  wet: 0,
  started: false,
});

/** 雨が降り始めてから地面が濡れきるまでの秒数 */
const SOAK_SECONDS = 20;

export function stepWeather(weather: Weather, weatherSeconds: number, dt: number): void {
  const mode = weather.override ?? weather.setting;
  const target = CONDITIONS[mode === 'auto' ? forecast(weatherSeconds, weather.seed) : mode];
  // 時間を早送りしている間は予報も速く進むので、移り変わりも速める
  const elapsed = Math.max(dt, weatherSeconds - weather.seconds);
  weather.seconds = weatherSeconds;
  const share = !weather.started
    ? 1
    : mode === 'auto'
      ? Math.min(elapsed / DRIFT_SECONDS, dt / CHOSEN_SECONDS)
      : dt / CHOSEN_SECONDS;
  // 青空から降り始めないように、雨脚は空が曇るまで強めない
  const clouded = !weather.started || target.rain <= weather.rain || weather.overcast >= 0.5;
  // 雲の無い空から降らないように、上がるときは雨がやんでから雲を減らす
  const clearing = weather.started && target.rain < weather.rain;
  for (const key of ['cloudAmount', 'overcast', 'rain', 'fog'] as const) {
    if (key === 'rain' && !clouded) continue;
    const gap = target[key] - weather[key];
    if (clearing && gap < 0 && (key === 'cloudAmount' || key === 'overcast')) continue;
    weather[key] = Math.abs(gap) <= share ? target[key] : weather[key] + Math.sign(gap) * share;
  }
  const soaked = weather.started ? Math.min(1, weather.wet + dt / SOAK_SECONDS) : 1;
  const dried = weather.wet - Math.min(elapsed / DRY_SECONDS, dt / CHOSEN_SECONDS);
  // 虹は雲が薄れてから見えるので、それより先に乾かさない
  const covered = weather.overcast > target.overcast;
  weather.wet = weather.rain > 0.3 ? soaked : covered ? weather.wet : clamp(dried, 0, 1);
  weather.started = true;
}

/** 設定画面で天気を選び直したら、URL の指定より優先する */
export function chooseWeather(weather: Weather, setting: WeatherMode): void {
  // 起動時に保存値を読み込むときは、まだ始まっていない
  if (weather.started && setting !== weather.setting) weather.override = null;
  weather.setting = setting;
}

export function rainbowStrength(
  { wet, rain, overcast }: Pick<Weather, 'wet' | 'rain' | 'overcast'>,
  sunHeight: number,
): number {
  return (
    smoothstep(wet * 2) *
    (1 - smoothstep((rain - 0.05) / 0.3)) *
    (1 - smoothstep((overcast - 0.2) / 0.5)) *
    smoothstep(sunHeight / 0.05) *
    // 虹の半径は 42 度なので、太陽がそれより高いと地平線の下に隠れる
    (1 - smoothstep((sunHeight - 0.45) / 0.2))
  );
}

const dull = ([r, g, b]: Rgb, overcast: number, dim: number): Rgb => {
  const luma = 0.3 * r + 0.6 * g + 0.1 * b;
  const grey = 0.75 * overcast;
  const scale = 1 - dim * overcast;
  return [(r + (luma - r) * grey) * scale, (g + (luma - g) * grey) * scale, (b + (luma - b) * grey) * scale];
};

/** 曇り空では直接の光が弱まって灰色になり、影が薄れる */
export function weatherLight(light: ReturnType<typeof daylight>, overcast: number): ReturnType<typeof daylight> {
  if (overcast <= 0) return light;
  return {
    ...light,
    lightColor: dull(light.lightColor, overcast, 0.75),
    ambientColor: dull(light.ambientColor, overcast, 0.28),
    sunDiscColor: dull(light.sunDiscColor, overcast, 1),
    shadow: light.shadow * (1 - 0.9 * overcast),
  };
}

/** 雨雲の底より上には降らない */
export const rainAt = (rain: number, altitude: number) => rain * (1 - smoothstep((altitude - 550) / 300));

/** 雲の上へ抜けると空は晴れている */
export const overcastAt = (overcast: number, altitude: number) => overcast * (1 - smoothstep((altitude - 1100) / 700));
