import { cloudDensity, cloudSpaceOffset, createCloudField, setCloudAmount, type CloudField } from './clouds';
import type { Herd } from './herd';
import { createWhale, forwardVector, MAX_DT, stepWhale, type Controls, type FloorHeight, type WhaleState } from './flight';
import { smoothstep } from './math';
import { createNightSky, skimStrength, touchSea, stepNightSky, summonAurora, type NightSky } from './nightSky';
import { SEA_LEVEL } from './terrain';
import { createClock, stepClock, type Clock } from './time';
import { daylight } from './timeLight';
import { createWeather, overcastAt, stepWeather, type Weather, type WeatherMode } from './weather';

export const REBASE_DISTANCE = 1024;

/** 画風ごとの描画はこの状態を読むだけにする */
export interface World {
  /** position は origin からの相対座標 */
  whale: WhaleState;
  origin: { x: number; z: number };
  /** 動きの演出に使う経過秒。時刻は clock を見る */
  time: number;
  clock: Clock;
  clouds: CloudField;
  weather: Weather;
  sky: NightSky;
}

/** seed は自動の天気と、流星群やオーロラの夜の並びを変える */
export const createWorld = (seed = 0): World => ({
  whale: createWhale(),
  origin: { x: 0, z: 0 },
  time: 0,
  clock: createClock(),
  clouds: createCloudField(),
  weather: createWeather(seed),
  sky: createNightSky(seed),
});

export function stepWorld(world: World, controls: Controls, frameTime: number, floor: FloorHeight): void {
  const dt = Math.min(frameTime, MAX_DT);
  const { whale, origin } = world;
  stepWhale(whale, controls, dt, (x, z) => floor(x + origin.x, z + origin.z));
  world.time += dt;
  stepClock(world.clock, dt);
  stepSkies(world, dt, floor);
  rebase(world);
}

/** クジラが原点から離れたら、原点を近くへ移す */
export function rebase({ whale, origin }: World): void {
  const { x, z } = whale.position;
  if (Math.abs(x) <= REBASE_DISTANCE && Math.abs(z) <= REBASE_DISTANCE) return;
  const shift = {
    x: Math.round(x / REBASE_DISTANCE) * REBASE_DISTANCE,
    z: Math.round(z / REBASE_DISTANCE) * REBASE_DISTANCE,
  };
  whale.position.x -= shift.x;
  whale.position.z -= shift.z;
  origin.x += shift.x;
  origin.z += shift.z;
}

/** 雲の量はこの刻みで変える。粗いと雲が目に見える大きさで現れる */
const AMOUNT_STEP = 0.01;

export function stepSkies(world: World, dt: number, floor: FloorHeight): void {
  const { weatherSeconds, hour } = world.clock;
  const { weather, whale, origin } = world;
  stepWeather(weather, weatherSeconds, dt);
  setCloudAmount(world.clouds, Math.round(weather.cloudAmount / AMOUNT_STEP) * AMOUNT_STEP);

  const x = whale.position.x + origin.x;
  const z = whale.position.z + origin.z;
  const skim = skimStrength(whale.position.y - SEA_LEVEL);
  stepNightSky(world.sky, dt, {
    weatherSeconds,
    darkness: daylight(hour, false).night,
    clearness: 1 - smoothstep((overcastAt(weather.overcast, whale.position.y - SEA_LEVEL) - 0.1) / 0.5),
    touch: skim > 0 && floor(x, z) <= SEA_LEVEL ? { x, z, strength: skim } : null,
  });
}

/** これより遠いクジラの跡は、画面で見分けられない */
const WAKE_RANGE = 500;

/** 海をかすめて泳ぐ他のクジラの下にも、光る跡を残す */
export function wakeHerd(world: World, herd: Herd, floor: FloorHeight): void {
  const { origin, whale, sky } = world;
  for (const pod of herd.pods) {
    for (const { position, opacity } of pod.whales) {
      const strength = skimStrength(position.y - SEA_LEVEL) * opacity;
      const away = Math.hypot(position.x - origin.x - whale.position.x, position.z - origin.z - whale.position.z);
      if (strength > 0 && away < WAKE_RANGE && floor(position.x, position.z) <= SEA_LEVEL) {
        touchSea(sky, position.x, position.z, strength, true);
      }
    }
  }
}

/** 世界を止めている間に天気を指定し直したときは、移り変わりを待たずに切り替える */
export function refreshWeather(world: World): void {
  world.weather.started = false;
  stepSkies(world, 0, () => Infinity);
}

/** URL の指定。rainbow は雨上がりの晴れ */
export function applyWeatherOptions(
  world: World,
  { weather, aurora }: { weather: WeatherMode | 'rainbow' | null; aurora: boolean },
): void {
  world.weather.override = weather === 'rainbow' ? 'clear' : weather;
  if (weather === 'rainbow') world.weather.wet = 1;
  if (aurora) summonAurora(world.sky, forwardVector(world.whale.yaw, 0), 1);
}

/** 原点からの相対座標の点が、どれだけ雲の中にあるか (0〜1)。クジラの位置を渡せばクジラの周りの濃さになる */
export function cloudDensityAt(world: World, position: { x: number; y: number; z: number }): number {
  const offset = cloudSpaceOffset(world.origin, world.clock.weatherSeconds);
  return cloudDensity(world.clouds, position.x + offset.x, position.y, position.z + offset.z);
}
