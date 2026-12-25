import type * as THREE from 'three';
import { bodyPitch, type WhaleState } from '../sim/flight';

/** モデルは +x が前、+y が上、+z が右 */
export function orientBody(object: THREE.Object3D, yaw: number, pitch: number, roll: number): void {
  object.rotation.set(roll, -yaw, pitch, 'YZX');
}

export const orientWhale = (object: THREE.Object3D, whale: WhaleState) =>
  orientBody(object, whale.yaw, bodyPitch(whale), whale.roll);
