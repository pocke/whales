import type { CameraState } from './camera';
import { approach, wrapAngle } from './math';
import type { SpeciesId } from '../whale/species';
import { COMPANIONS, sleepWeight, type Sleep } from './sleep';

/** 眠る間にカメラが回る速さ (rad/s) */
export const ORBIT_SPEED = 0.12;
/** 起きるときに視線を正面へ戻す時定数 (秒) */
export const WAKE_LOOK_SECONDS = 0.5;
/** 真後ろから正面へ戻すときに、上から回り込むために見下ろす角度の目標 (rad) と、それを追う時定数 (秒) */
export const WAKE_RISE = 0.9;
export const WAKE_RISE_TAU = 0.35;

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
    // 低いまま正面へ回り込むと、定位置へ向かう途中の仲間をカメラが突き抜ける
    const aside = Math.abs(wrapAngle(camera.lookYaw)) / Math.PI;
    camera.lookYaw = approach(wrapAngle(camera.lookYaw), 0, dt, WAKE_LOOK_SECONDS);
    camera.lookPitch = approach(camera.lookPitch, -WAKE_RISE * aside, dt, WAKE_RISE_TAU);
    camera.targetDistance = approach(camera.targetDistance, distance, dt, 0.6);
  }
}
