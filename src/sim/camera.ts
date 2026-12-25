import { forwardVector, type FloorHeight, type Vec3, type WhaleState } from './flight';
import { approach, clamp, wrapAngle } from './math';

const DEFAULT_DISTANCE = 30;
const MIN_DISTANCE = 16;
const MAX_DISTANCE = 90;
const ELEVATION = 0.24;
const AIM_HEIGHT = 2;
const FLOOR_MARGIN = 2;
const TITLE_VIEW = { yaw: -2.3, pitch: 0.12, distance: 26 };

export interface CameraState {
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
}

function place(camera: CameraState, whale: WhaleState, floor: FloorHeight) {
  const viewPitch = clamp(camera.pitch * 0.6 - ELEVATION + camera.lookPitch, -1.3, 1.2);
  const f = forwardVector(camera.yaw + camera.lookYaw, viewPitch);
  const { x, y, z } = whale.position;
  camera.target = { x, y: y + AIM_HEIGHT, z };
  const px = x - f.x * camera.distance;
  const pz = z - f.z * camera.distance;
  const py = y + AIM_HEIGHT - f.y * camera.distance;
  camera.position = { x: px, y: Math.max(py, floor(px, pz) + FLOOR_MARGIN), z: pz };
}

export function createCamera(whale: WhaleState): CameraState {
  const camera: CameraState = {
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

export function zoomCamera(camera: CameraState, wheelDelta: number): void {
  camera.targetDistance = clamp(camera.targetDistance * Math.exp(wheelDelta * 0.001), MIN_DISTANCE, MAX_DISTANCE);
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
    camera.lookYaw = approach(camera.lookYaw, TITLE_VIEW.yaw, dt, 0.8);
    camera.lookPitch = approach(camera.lookPitch, TITLE_VIEW.pitch, dt, 0.8);
  } else if (!input.freeLook) {
    camera.lookYaw = approach(camera.lookYaw, 0, dt, 0.35);
    camera.lookPitch = approach(camera.lookPitch, 0, dt, 0.35);
  }
  const distance = input.title ? TITLE_VIEW.distance : camera.targetDistance;
  camera.distance = approach(camera.distance, distance, dt, 0.25);
  place(camera, whale, floor);
}

export function shiftCamera(camera: CameraState, shift: { x: number; z: number }): void {
  for (const point of [camera.position, camera.target]) {
    point.x -= shift.x;
    point.z -= shift.z;
  }
}

export function cameraRight(camera: CameraState): Vec3 {
  const x = camera.target.x - camera.position.x;
  const z = camera.target.z - camera.position.z;
  const length = Math.hypot(x, z) || 1;
  return { x: -z / length, y: 0, z: x / length };
}
