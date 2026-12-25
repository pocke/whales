import type { CameraState } from './camera';
import { forwardVector, type FloorHeight, type Vec3, type WhaleState } from './flight';
import { clamp, wrapAngle } from './math';

/** カメラがクジラの位置より上を見る高さ。追いかけるカメラの、ザトウクジラでの値と同じ */
const AIM_HEIGHT = 2;
/** 手前の切り取り面が地面に入らない高さと、まわりを調べる幅 */
const CLEARANCE = 5;
const PROBE = 4;

export interface PhotoView {
  yaw: number;
  pitch: number;
  distance: number;
  /** 見る点とカメラをまとめて上下する量 (m) */
  height: number;
  zoom: number;
  roll: number;
  /** 寄れる最短の距離。クジラの体長で決まる */
  near: number;
}

export const PHOTO_LIMITS = {
  pitch: [-1.4, 1.4],
  // 下限は PhotoView の near
  distance: [0, 200],
  height: [-40, 40],
  zoom: [0.5, 4],
  roll: [-Math.PI / 2, Math.PI / 2],
} as const;

export function photoViewFrom(
  { position, target }: Pick<CameraState, 'position' | 'target'>,
  whale: WhaleState,
  length: number,
): PhotoView {
  const x = target.x - position.x;
  const y = target.y - position.y;
  const z = target.z - position.z;
  const distance = Math.hypot(x, y, z);
  return {
    yaw: Math.atan2(z, x),
    pitch: Math.asin(y / distance),
    distance,
    height: target.y - whale.position.y - AIM_HEIGHT,
    zoom: 1,
    roll: 0,
    // 原点から体の先までは体長の半分で、その先に手前の切り取り面の分を空ける
    near: length / 2 + 3,
  };
}

export function adjustPhotoView(view: PhotoView, change: Partial<PhotoView>): PhotoView {
  const next = { ...view, yaw: wrapAngle(view.yaw + (change.yaw ?? 0)) };
  for (const key of ['pitch', 'distance', 'height', 'zoom', 'roll'] as const) {
    const [min, max] = PHOTO_LIMITS[key];
    next[key] = clamp(view[key] + (change[key] ?? 0), key === 'distance' ? view.near : min, max);
  }
  return next;
}

export function photoCamera(view: PhotoView, whale: WhaleState, floor: FloorHeight): { position: Vec3; target: Vec3; roll: number } {
  const { x: whaleX, y: whaleY, z: whaleZ } = whale.position;
  const target = { x: whaleX, y: Math.max(whaleY + AIM_HEIGHT + view.height, floor(whaleX, whaleZ) + 1), z: whaleZ };
  const forward = forwardVector(view.yaw, view.pitch);
  const x = target.x - forward.x * view.distance;
  const z = target.z - forward.z * view.distance;
  const ground = Math.max(
    floor(x, z),
    floor(x - PROBE, z),
    floor(x + PROBE, z),
    floor(x, z - PROBE),
    floor(x, z + PROBE),
  );
  const y = Math.max(target.y - forward.y * view.distance, ground + CLEARANCE);
  return { position: { x, y, z }, target, roll: view.roll };
}
