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

/** 風の時計は朝の 8 時から数えるので、番号は昼の側で変わる */
const nightNumber = (weatherSeconds: number) => Math.floor(weatherSeconds / DAY_SECONDS);
export const isMeteorShower = (weatherSeconds: number) => {
  const night = nightNumber(weatherSeconds);
  return night > 0 && hash01(night, 41) < 0.2;
};
const isAuroraNight = (weatherSeconds: number) => {
  const night = nightNumber(weatherSeconds);
  return night > 0 && hash01(night, 53) < 0.35;
};

export const METEOR_LIFE = 1.2;
const MAX_METEORS = 12;
const METEOR_GAP = { usual: 24, shower: 1.3 };

export interface Meteor {
  born: number;
  age: number;
  /** 光り始めと消える場所。空の向き (単位ベクトル) */
  from: Vec3;
  to: Vec3;
}

const AURORA_RISE = 8;
const SUMMONED_SECONDS = 45;

/** 海面からの高さ altitude を泳ぐクジラが、下の海を光らせる強さ (0〜1) */
export const skimStrength = (altitude: number) => 1 - smoothstep((altitude - 25) / 45);

export const TRAIL_LIFE = 9;
const TRAIL_POINTS = 16;
/** この距離ぶん離れるまでは、同じ点を光らせ直す */
const TRAIL_STEP = 14;

/** 海に触れた跡。x と z は原点の移動を含む世界座標 */
export interface Touch {
  x: number;
  z: number;
  strength: number;
  age: number;
}

export interface NightSky {
  time: number;
  drawn: number;
  wait: number;
  meteors: Meteor[];
  /** 0〜1 */
  aurora: number;
  auroraAim: { x: number; z: number };
  summoned: { strength: number; left: number };
  trail: Touch[];
}

export const createNightSky = (): NightSky => ({
  time: 0,
  drawn: 0,
  wait: 6,
  meteors: [],
  aurora: 0,
  auroraAim: { x: 0, z: -1 },
  summoned: { strength: 0, left: 0 },
  trail: [],
});

const normalize = ({ x, y, z }: Vec3): Vec3 => {
  const length = Math.hypot(x, y, z) || 1;
  return { x: x / length, y: y / length, z: z / length };
};

/** direction の向きを通る流れ星を 1 つ流す。省くと空のどこかになる */
export function summonShootingStar(sky: NightSky, direction?: Vec3): void {
  const next = () => hash01(sky.drawn++, 7);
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
  sky.meteors.push({ born: sky.time + sky.drawn * 1e-6, age: 0, from: offset(-length), to: offset(length) });
}

/** toward (水平の向き) の空にオーロラを呼ぶ。しばらくすると消える */
export function summonAurora(sky: NightSky, toward: { x: number; z: number }, strength: number): void {
  const length = Math.hypot(toward.x, toward.z);
  if (length > 0) sky.auroraAim = { x: toward.x / length, z: toward.z / length };
  sky.summoned = { strength: clamp(strength, 0, 1), left: SUMMONED_SECONDS };
}

/** 海に触れた場所を青く光らせる。x と z は世界座標 */
export function touchSea(sky: NightSky, x: number, z: number, strength: number): void {
  const last = sky.trail.at(-1);
  if (last && Math.hypot(last.x - x, last.z - z) < TRAIL_STEP) {
    last.strength = Math.max(strength, last.strength);
    last.age = 0;
    return;
  }
  if (sky.trail.length >= TRAIL_POINTS) sky.trail.shift();
  sky.trail.push({ x, z, strength, age: 0 });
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
      const gap = METEOR_GAP[isMeteorShower(weatherSeconds) ? 'shower' : 'usual'];
      sky.wait = gap * (0.3 + 1.4 * hash01(sky.drawn++, 11));
      summonShootingStar(sky);
    }
  }

  sky.summoned.left = Math.max(0, sky.summoned.left - dt);
  const natural = isAuroraNight(weatherSeconds) ? 0.75 : 0;
  const target = Math.max(natural, sky.summoned.left > 0 ? sky.summoned.strength : 0) * darkness * clearness;
  const gap = target - sky.aurora;
  const share = dt / AURORA_RISE;
  sky.aurora = Math.abs(gap) <= share ? target : sky.aurora + Math.sign(gap) * share;

  for (const point of sky.trail) point.age += dt;
  sky.trail = sky.trail.filter((point) => point.age < TRAIL_LIFE);
  if (touch) touchSea(sky, touch.x, touch.z, touch.strength);
}
