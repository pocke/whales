import { applyCameraLook, zoomCamera, type CameraState } from './camera';
import { applyLook, type Controls, type WhaleState } from './flight';

/** 1 フレーム分の操作。キーボード・マウスなどの機器ごとの値はここへ変換してから渡す */
export interface PlayerInput extends Controls {
  /** 向きの変化量 (ラジアン)。yaw は右が正、pitch は上が正 */
  steerYaw: number;
  steerPitch: number;
  /** 見回し中は進路を変えず、lookYaw / lookPitch だけカメラを回す */
  lookingAround: boolean;
  lookYaw: number;
  lookPitch: number;
  /** カメラ距離の変化。距離は exp(zoom) 倍になる */
  zoom: number;
}

export const IDLE_INPUT: Readonly<PlayerInput> = {
  turn: 0,
  climb: 0,
  throttle: 0,
  steerYaw: 0,
  steerPitch: 0,
  lookingAround: false,
  lookYaw: 0,
  lookPitch: 0,
  zoom: 0,
};

export function applyPlayerInput(whale: WhaleState, camera: CameraState, input: PlayerInput): void {
  applyLook(whale, input.steerYaw, input.steerPitch);
  applyCameraLook(camera, input.lookYaw, input.lookPitch);
  zoomCamera(camera, input.zoom);
  if (input.lookingAround || input.zoom !== 0) whale.idleTime = 0;
}
