import { createWhale, MAX_DT, stepWhale, type Controls, type FloorHeight, type Vec3, type WhaleState } from './flight';

export const REBASE_DISTANCE = 1024;

/** 画風ごとの描画はこの状態を読むだけにする */
export interface World {
  /** position は origin からの相対座標 */
  whale: WhaleState;
  origin: { x: number; z: number };
  time: number;
  sunDirection: Vec3;
}

export const createWorld = (): World => ({
  whale: createWhale(),
  origin: { x: 0, z: 0 },
  time: 0,
  sunDirection: { x: 0.33, y: 0.7, z: 0.63 },
});

export function stepWorld(world: World, controls: Controls, frameTime: number, floor: FloorHeight): void {
  const dt = Math.min(frameTime, MAX_DT);
  const { whale, origin } = world;
  stepWhale(whale, controls, dt, (x, z) => floor(x + origin.x, z + origin.z));
  world.time += dt;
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
