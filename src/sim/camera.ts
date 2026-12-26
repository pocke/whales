import { forwardVector, type FloorHeight, type Vec3, type WhaleState } from './flight';
import { kickSurge } from './kick';
import { approach, clamp, wrapAngle } from './math';
import { cameraHeight } from './water';

export const DEFAULT_DISTANCE = 30;
const MIN_DISTANCE = 16;
const MAX_DISTANCE = 90;
export const ELEVATION = 0.24;
export const AIM_HEIGHT = 2;
const FLOOR_MARGIN = 6;
/** ダッシュ中にカメラが離れる割合 */
const DASH_PULL = 0.25;
/** 尾の打ち下ろしに合わせて、さらに離れる割合 */
const KICK_PULL = 0.05;
const TITLE_VIEW = { yaw: -2.3, pitch: 0.12, distance: 26 };

/** 上の距離はザトウクジラ (14 m) に合わせた値なので、他の体長ではこの倍率を掛ける */
export const cameraScaleFor = (length: number) => (length / 14) ** 0.7;

export interface CameraState {
  scale: number;
  yaw: number;
  pitch: number;
  lookYaw: number;
  lookPitch: number;
  distance: number;
  targetDistance: number;
  position: Vec3;
  target: Vec3;
}

export interface CameraInput {
  freeLook: boolean;
  title: boolean;
  /** 動きを減らす設定。尾を打つのに合わせた強調をしない */
  calm?: boolean;
}

function place(camera: CameraState, whale: WhaleState, floor: FloorHeight, surge = 0) {
  const viewPitch = clamp(camera.pitch * 0.6 - ELEVATION + camera.lookPitch, -1.3, 1.2);
  const f = forwardVector(camera.yaw + camera.lookYaw, viewPitch);
  const { x, y, z } = whale.position;
  const distance = camera.distance * camera.scale * (1 + DASH_PULL * whale.dash + KICK_PULL * surge);
  const aim = y + AIM_HEIGHT * camera.scale;
  camera.target = { x, y: aim, z };
  const px = x - f.x * distance;
  const pz = z - f.z * distance;
  const py = aim - f.y * distance;
  camera.position = { x: px, y: Math.max(cameraHeight(py, y), floor(px, pz) + FLOOR_MARGIN), z: pz };
}

export function createCamera(whale: WhaleState, scale = 1): CameraState {
  const camera: CameraState = {
    scale,
    yaw: whale.yaw,
    pitch: whale.pitch,
    lookYaw: 0,
    lookPitch: 0,
    distance: DEFAULT_DISTANCE,
    targetDistance: DEFAULT_DISTANCE,
    position: { x: 0, y: 0, z: 0 },
    target: { x: 0, y: 0, z: 0 },
  };
  place(camera, whale, () => -Infinity);
  return camera;
}

export function applyCameraLook(camera: CameraState, dYaw: number, dPitch: number): void {
  camera.lookYaw = wrapAngle(camera.lookYaw + dYaw);
  camera.lookPitch = clamp(camera.lookPitch + dPitch, -1.2, 1.2);
}

export function zoomCamera(camera: CameraState, change: number): void {
  camera.targetDistance = clamp(camera.targetDistance * Math.exp(change), MIN_DISTANCE, MAX_DISTANCE);
}

export function stepCamera(
  camera: CameraState,
  whale: WhaleState,
  input: CameraInput,
  dt: number,
  floor: FloorHeight,
): void {
  camera.yaw = approach(camera.yaw, whale.yaw, dt, 0.6);
  camera.pitch = approach(camera.pitch, whale.pitch, dt, 0.6);
  if (input.title) {
    const away = wrapAngle(camera.lookYaw - TITLE_VIEW.yaw);
    camera.lookYaw = wrapAngle(TITLE_VIEW.yaw + approach(away, 0, dt, 0.8));
    camera.lookPitch = approach(camera.lookPitch, TITLE_VIEW.pitch, dt, 0.8);
  } else if (!input.freeLook) {
    camera.lookYaw = approach(camera.lookYaw, 0, dt, 0.35);
    camera.lookPitch = approach(camera.lookPitch, 0, dt, 0.35);
  }
  const distance = input.title ? TITLE_VIEW.distance : camera.targetDistance;
  camera.distance = approach(camera.distance, distance, dt, 0.25);
  place(camera, whale, floor, input.calm ? 0 : kickSurge(whale, whale.tempo));
}
