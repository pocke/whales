import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createSeabed } from '../sim/seabed';
import { createWorld } from '../sim/world';
import { createLighting } from './material';
import { noiseLattice } from './noiseLattice';
import { createUnderwater } from './underwater';

describe('the things on the sea floor', () => {
  it('draws only those toward which the camera looks, and follows when it turns', () => {
    const seabed = createSeabed(() => -30);
    const view = createUnderwater(createLighting(), 'pictureBook', seabed);
    const world = createWorld();
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.5, 1000);
    camera.position.set(0, -10, 0);
    // 海底は数回に分けて作られる
    for (let i = 0; i < 100; i++) view.update(world, camera);
    const places = () => {
      camera.updateMatrixWorld();
      view.prepare(camera);
      return view.object.children.slice(0, 4).flatMap((child) => {
        const geometry = (child as THREE.Mesh).geometry as THREE.InstancedBufferGeometry;
        const at = geometry.getAttribute('iPlace');
        return Array.from({ length: geometry.instanceCount }, (_, i) => at.getZ(i));
      });
    };
    const total = [...seabed.cells.values()].flat().length;
    const north = places();
    camera.rotation.y = Math.PI;
    const south = places();
    expect(north.length).toBeGreaterThan(0);
    expect(north.length).toBeLessThan(total / 2);
    expect(Math.max(...north)).toBeLessThan(80);
    expect(Math.min(...south)).toBeGreaterThan(-80);
  });

  it('chooses again when more of the floor is made or thinned out, though the view stays', () => {
    let kept = 1;
    const view = createUnderwater(createLighting(), 'pictureBook', createSeabed(() => -30), () => kept);
    const world = createWorld();
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.5, 1000);
    camera.position.set(0, -10, 0);
    camera.updateMatrixWorld();
    const drawn = (updates: number) => {
      for (let i = 0; i < updates; i++) view.update(world, camera);
      view.prepare(camera);
      return view.object.children.slice(0, 4).reduce((sum, child) => sum + ((child as THREE.Mesh).geometry as THREE.InstancedBufferGeometry).instanceCount, 0);
    };
    const first = drawn(1);
    const whole = drawn(100);
    expect(whole).toBeGreaterThan(first);
    kept = 0;
    expect(drawn(1)).toBe(0);
    kept = 1;
    expect(drawn(1)).toBe(whole);
  });

  it.each(['watercolor', 'realistic'] as const)('reads the %s patterns from a texture instead of hashing them per pixel', (style) => {
    const view = createUnderwater(createLighting(style), style, createSeabed(() => -30));
    // vPaint で模様を付けるのは、海底の物 4 種類と魚の群れ
    const solids = view.object.children
      .map((child) => (child as THREE.Mesh).material as THREE.ShaderMaterial)
      .filter((material) => material.fragmentShader.includes('in vec3 vPaint;'));
    expect(solids).toHaveLength(5);
    for (const material of solids) {
      expect(material.uniforms.noiseLattice!.value).toBe(noiseLattice());
      expect(material.fragmentShader.split('void main')[1]).not.toContain('noise3(');
    }
  });
});
