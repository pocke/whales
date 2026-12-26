import type { CameraState } from './camera';
import { approach, wrapAngle } from './math';
import type { SpeciesId } from '../whale/species';
import { COMPANIONS, sleepWeight, type Sleep } from './sleep';

/** 眠る間にカメラが回る速さ (rad/s) */
export const ORBIT_SPEED = 0.12;
/** 起きるときに視線を正面へ戻す時定数 (秒)。速いと、泳ぎ去る仲間がよける前にカメラが突っ切る */
export const WAKE_LOOK_SECONDS = 1.5;

/** 眠っている画面のカメラを 1 フレーム分動かす。distance は眠る前の targetDistance */
export function steerSleepCamera(
  camera: CameraState,
  sleep: Sleep,
  species: SpeciesId,
  distance: number,
  dt: number,
): void {
  if (sleep.phase === 'sleeping') {
    camera.lookYaw = wrapAngle(camera.lookYaw + dt * ORBIT_SPEED * sleepWeight(sleep));
    camera.lookPitch = approach(camera.lookPitch, 0.35, dt, 1.5);
    const wanted = COMPANIONS[species] > 0 ? 40 : 28;
    camera.targetDistance = approach(camera.targetDistance, Math.max(distance, wanted), dt, 1.5);
  } else {
    camera.lookYaw = approach(wrapAngle(camera.lookYaw), 0, dt, WAKE_LOOK_SECONDS);
    camera.lookPitch = approach(camera.lookPitch, 0, dt, 0.5);
    camera.targetDistance = approach(camera.targetDistance, distance, dt, 0.6);
  }
}
