import type * as THREE from 'three';
import { bodyPitch, type WhaleState } from '../sim/flight';

/** モデルは +x が前、+y が上、+z が右 */
export function orientWhale(object: THREE.Object3D, whale: WhaleState): void {
  object.rotation.set(whale.roll, -whale.yaw, bodyPitch(whale), 'YZX');
}
