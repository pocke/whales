import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { punching } from './rift';

describe('punching', () => {
  // クジラは粗さが違うと別のメッシュになり、材質は同じ物を使う
  it('restores a material shared by several meshes', () => {
    const material = new THREE.ShaderMaterial();
    const group = new THREE.Group().add(new THREE.Mesh(undefined, material), new THREE.Mesh(undefined, material));
    let during: THREE.Blending | undefined;
    punching(group, () => (during = material.blending));
    expect(during).toBe(THREE.CustomBlending);
    expect(material.blending).toBe(THREE.NormalBlending);
  });
});
