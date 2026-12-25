import { cloudDensity, cloudSpaceOffset, createCloudField, type CloudField } from './clouds';
import { createWhale, MAX_DT, stepWhale, type Controls, type FloorHeight, type WhaleState } from './flight';
import { createClock, stepClock, type Clock } from './time';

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
}

export const createWorld = (): World => ({
  whale: createWhale(),
  origin: { x: 0, z: 0 },
  time: 0,
  clock: createClock(),
  clouds: createCloudField(),
});

export function stepWorld(world: World, controls: Controls, frameTime: number, floor: FloorHeight): void {
  const dt = Math.min(frameTime, MAX_DT);
  const { whale, origin } = world;
  stepWhale(whale, controls, dt, (x, z) => floor(x + origin.x, z + origin.z));
  world.time += dt;
  stepClock(world.clock, dt);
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

/** 原点からの相対座標の点が、どれだけ雲の中にあるか (0〜1)。クジラの位置を渡せばクジラの周りの濃さになる */
export function cloudDensityAt(world: World, position: { x: number; y: number; z: number }): number {
  const offset = cloudSpaceOffset(world.origin, world.clock.weatherSeconds);
  return cloudDensity(world.clouds, position.x + offset.x, position.y, position.z + offset.z);
}
