import type { Vec3 } from './flight';
import { clamp, smoothstep } from './math';
import { hash01 } from './random';
import { DAY_SECONDS } from './time';

/** 月が満ち欠けを一巡りする日数 */
const MOON_DAYS = 8;
/** 0 が新月、0.5 が満月。最初の夜は三日月 */
export const moonPhase = (weatherSeconds: number) => {
  const phase = (weatherSeconds / (DAY_SECONDS * MOON_DAYS) + 0.15) % 1;
  return phase < 0 ? phase + 1 : phase;
};

const nightNumber = (weatherSeconds: number) => Math.floor(weatherSeconds / DAY_SECONDS);
export const isMeteorShower = (weatherSeconds: number, seed: number) =>
  hash01(nightNumber(weatherSeconds), 41 + seed * 101) < 0.2;
const isAuroraNight = (weatherSeconds: number, seed: number) =>
  hash01(nightNumber(weatherSeconds), 53 + seed * 101) < 0.35;

export const METEOR_LIFE = 1.2;
export const MAX_METEORS = 12;
const METEOR_GAP = { usual: 24, shower: 1.3 };

export interface Meteor {
  age: number;
  /** 光り始めと消える場所。空の向き (単位ベクトル) */
  from: Vec3;
  to: Vec3;
}

const AURORA_RISE = 8;
const SUMMONED_SECONDS = 45;

/** 海面からの高さ altitude を泳ぐクジラが、下の海を光らせる強さ (0〜1) */
/** altitude は海面からの高さ。水面のすぐ下でも光り、深く潜ると消える */
export const skimStrength = (altitude: number) => (1 - smoothstep((altitude - 25) / 45)) * smoothstep((altitude + 30) / 20);

export const TRAIL_LIFE = 9;
// 最高速で TRAIL_LIFE 秒進む距離を、途切れずに残せる数
const TRAIL_POINTS = 20;
const OTHER_TRAIL_POINTS = 12;
/** この距離ぶん離れるまでは、同じ点を光らせ直す */
const TRAIL_STEP = 14;

/** 海に触れた跡。x と z は原点の移動を含む世界座標 */
export interface Touch {
  x: number;
  z: number;
  strength: number;
  age: number;
  /** プレイヤー以外のクジラの跡 */
  other?: true;
}

export interface NightSky {
  /** 流星群とオーロラの夜を決める値 */
  seed: number;
  time: number;
  drawn: number;
  wait: number;
  meteors: Meteor[];
  /** 0〜1 */
  aurora: number;
  auroraAim: { x: number; z: number };
  /** auroraAim が少しずつ向かう先 */
  auroraToward: { x: number; z: number };
  summoned: { strength: number; left: number };
  trail: Touch[];
}

export const createNightSky = (seed = 0): NightSky => ({
  seed,
  time: 0,
  drawn: 0,
  wait: 6,
  meteors: [],
  aurora: 0,
  auroraAim: { x: 0, z: -1 },
  auroraToward: { x: 0, z: -1 },
  summoned: { strength: 0, left: 0 },
  trail: [],
});

const normalize = ({ x, y, z }: Vec3): Vec3 => {
  const length = Math.hypot(x, y, z) || 1;
  return { x: x / length, y: y / length, z: z / length };
};

/** direction の向きを通る流れ星を 1 つ流す。省くと空のどこかになる */
export function summonShootingStar(sky: NightSky, direction?: Vec3): void {
  const next = () => hash01(sky.drawn++, 7 + sky.seed * 101);
  const azimuth = next() * Math.PI * 2;
  const height = 0.35 + next() * 0.45;
  const center = normalize(
    direction ?? { x: Math.cos(azimuth) * Math.cos(height), y: Math.sin(height), z: Math.sin(azimuth) * Math.cos(height) },
  );
  const side = normalize({ x: -center.z, y: 0, z: center.x || 1e-6 });
  const lean = next() < 0.5 ? -1 : 1;
  const length = 0.14 + next() * 0.12;
  const offset = (along: number) =>
    normalize({
      x: center.x + side.x * along * lean,
      y: center.y - along * 0.55,
      z: center.z + side.z * along * lean,
    });
  if (sky.meteors.length >= MAX_METEORS) sky.meteors.shift();
  sky.meteors.push({ age: 0, from: offset(-length), to: offset(length) });
}

/** toward (水平の向き) の空にオーロラを呼ぶ。しばらくすると消える */
export function summonAurora(sky: NightSky, toward: { x: number; z: number }, strength: number): void {
  const length = Math.hypot(toward.x, toward.z);
  if (length > 0) sky.auroraToward = { x: toward.x / length, z: toward.z / length };
  // 出ていないときは、呼んだ方角にそのまま現れる
  if (sky.aurora === 0) sky.auroraAim = { ...sky.auroraToward };
  sky.summoned = { strength: clamp(strength, 0, 1), left: SUMMONED_SECONDS };
}

/** 海に触れた場所を青く光らせる。x と z は世界座標。他のクジラの跡は、プレイヤーの跡を押し出さない */
export function touchSea(sky: NightSky, x: number, z: number, strength: number, other = false): void {
  const near = sky.trail.find((point) => Math.hypot(point.x - x, point.z - z) < TRAIL_STEP);
  if (near) {
    near.strength = Math.max(strength, near.strength);
    near.age = 0;
    return;
  }
  const same = sky.trail.filter((point) => !!point.other === other);
  if (same.length >= (other ? OTHER_TRAIL_POINTS : TRAIL_POINTS)) sky.trail.splice(sky.trail.indexOf(same[0]), 1);
  sky.trail.push({ x, z, strength, age: 0, ...(other && { other }) });
}

/** オーロラの向きを変える速さ (rad/s) */
const SWING = 0.3;

function swingAurora(sky: NightSky, dt: number) {
  const { auroraAim: from, auroraToward: to } = sky;
  const rest = Math.atan2(from.x * to.z - from.z * to.x, from.x * to.x + from.z * to.z);
  const turn = clamp(rest, -SWING * dt, SWING * dt);
  if (turn === rest) sky.auroraAim = { ...to };
  else {
    const cos = Math.cos(turn);
    const sin = Math.sin(turn);
    sky.auroraAim = { x: from.x * cos - from.z * sin, z: from.x * sin + from.z * cos };
  }
}

export interface NightState {
  weatherSeconds: number;
  /** 夜の暗さ (0〜1) */
  darkness: number;
  /** 空の晴れ具合 (0〜1) */
  clearness: number;
  /** いま海の近くを泳いでいる場所 */
  touch: { x: number; z: number; strength: number } | null;
}

export function stepNightSky(sky: NightSky, dt: number, { weatherSeconds, darkness, clearness, touch }: NightState): void {
  sky.time += dt;

  for (const meteor of sky.meteors) meteor.age += dt;
  sky.meteors = sky.meteors.filter((meteor) => meteor.age < METEOR_LIFE);
  if (darkness > 0.6) {
    sky.wait -= dt;
    if (sky.wait <= 0) {
      const gap = METEOR_GAP[isMeteorShower(weatherSeconds, sky.seed) ? 'shower' : 'usual'];
      sky.wait = gap * (0.3 + 1.4 * hash01(sky.drawn++, 11 + sky.seed * 101));
      summonShootingStar(sky);
    }
  }

  sky.summoned.left = Math.max(0, sky.summoned.left - dt);
  swingAurora(sky, dt);
  const natural = isAuroraNight(weatherSeconds, sky.seed) ? 0.75 : 0;
  const target = Math.max(natural, sky.summoned.left > 0 ? sky.summoned.strength : 0) * darkness * clearness;
  const gap = target - sky.aurora;
  const share = dt / AURORA_RISE;
  const aurora = Math.abs(gap) <= share ? target : sky.aurora + Math.sign(gap) * share;
  // 時刻を早送りすると、消えきる前に朝になる
  sky.aurora = Math.min(aurora, darkness);

  for (const point of sky.trail) point.age += dt;
  sky.trail = sky.trail.filter((point) => point.age < TRAIL_LIFE);
  if (touch) touchSea(sky, touch.x, touch.z, touch.strength);
}
