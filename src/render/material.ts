import * as THREE from 'three';
import type { Vec3 } from '../sim/flight';

export type Lighting = ReturnType<typeof createLighting>;

export function createLighting(sun: Vec3) {
  return {
    sunDir: { value: new THREE.Vector3(sun.x, sun.y, sun.z).normalize() },
    sunColor: { value: new THREE.Color(0.92, 0.86, 0.72) },
    ambientColor: { value: new THREE.Color(0.3, 0.4, 0.52) },
  };
}

export const shader = (parameters: THREE.ShaderMaterialParameters) =>
  new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, ...parameters });

export function fullScreenTriangle(material: THREE.ShaderMaterial) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}
