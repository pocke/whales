import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createWhale, forwardVector } from '../sim/flight';
import { orientWhale } from './orientation';

describe('whale orientation', () => {
  const oriented = (yaw: number, pitch: number, roll: number) => {
    const whale = createWhale();
    Object.assign(whale, { yaw, pitch, roll, verticalSpeed: whale.speed * Math.sin(pitch) });
    const object = new THREE.Object3D();
    orientWhale(object, whale);
    return (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyQuaternion(object.quaternion);
  };

  it("points the model's +x axis along the swimming direction", () => {
    const nose = oriented(0.7, 0.4, 0.3)(1, 0, 0);
    const f = forwardVector(0.7, 0.4);
    expect(nose.x).toBeCloseTo(f.x, 5);
    expect(nose.y).toBeCloseTo(f.y, 5);
    expect(nose.z).toBeCloseTo(f.z, 5);
  });

  it('lowers the right flipper for a positive roll', () => {
    expect(oriented(0, 0, 0.3)(0, 0, 1).y).toBeLessThan(0);
  });
});
