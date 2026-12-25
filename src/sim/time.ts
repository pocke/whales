import { clamp, smoothstep } from './math';

/** 1 日の長さ (実時間の秒) */
export const DAY_SECONDS = 1200;
export const HOUR_SECONDS = DAY_SECONDS / 24;
export const START_HOUR = 8;
export const MAX_SPEED = 1000;

export interface Skip {
  from: number;
  hours: number;
  duration: number;
  elapsed: number;
}

export interface Clock {
  /** 0〜24 未満 */
  hour: number;
  /** 時間の進む速さの倍率。0 で停止 */
  speed: number;
  /** 風が吹いた時間の合計 (秒)。雲はこの値の分だけ流れる */
  weatherSeconds: number;
  skip: Skip | null;
}

const wrapHour = (hour: number) => ((hour % 24) + 24) % 24;

export const createClock = (hour = START_HOUR): Clock => ({
  hour: wrapHour(hour),
  speed: 1,
  weatherSeconds: 0,
  skip: null,
});

export function setHour(clock: Clock, hour: number): void {
  clock.hour = wrapHour(hour);
  clock.skip = null;
}

export function setSpeed(clock: Clock, speed: number): void {
  if (!Number.isNaN(speed)) clock.speed = clamp(speed, 0, MAX_SPEED);
}

/** hours 時間ぶんを duration 秒かけて早送りする。時間が止まっていても進む */
export function skipHours(clock: Clock, hours: number, duration = 4): void {
  clock.skip = { from: clock.hour, hours, duration: Math.max(duration, 1e-3), elapsed: 0 };
}

export function stepClock(clock: Clock, dt: number): void {
  const { skip } = clock;
  if (!skip) {
    clock.hour = wrapHour(clock.hour + (dt * clock.speed) / HOUR_SECONDS);
    // 時間を止めても風は吹く
    clock.weatherSeconds += dt * Math.max(1, clock.speed);
    return;
  }
  const progress = (seconds: number) => smoothstep(seconds / skip.duration);
  const before = progress(skip.elapsed);
  skip.elapsed = clamp(skip.elapsed + dt, 0, skip.duration);
  // 浮動小数点の誤差で終わりが 1 フレーム遅れないようにする
  const done = skip.duration - skip.elapsed < 1e-9;
  const after = done ? 1 : progress(skip.elapsed);
  clock.hour = wrapHour(skip.from + skip.hours * after);
  clock.weatherSeconds += skip.hours * (after - before) * HOUR_SECONDS;
  if (done) clock.skip = null;
}

/** "18.5" と "18:30" のどちらでも読む */
export function parseHour(text: string): number | null {
  const match = /^(-?\d+(?:\.\d+)?)$|^(\d{1,2}):([0-5]\d)$/.exec(text.trim());
  if (!match) return null;
  const hour = match[1] !== undefined ? Number(match[1]) : Number(match[2]) + Number(match[3]) / 60;
  // 桁の多い数は Infinity になる
  return Number.isFinite(hour) ? wrapHour(hour) : null;
}

export function formatHour(hour: number): string {
  const minutes = Math.round(wrapHour(hour) * 60) % 1440;
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
}
