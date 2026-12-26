import type * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createSpoutPool, SPOUT_LIFE } from '../sim/spouts';
import { createLighting } from './material';
import { createSpouts } from './spouts';

const lighting = () => createLighting();

describe('createSpouts', () => {
  it('draws the living blows relative to the origin with one mesh', () => {
    const view = createSpouts(lighting(), 'pictureBook');
    const pool = createSpoutPool();
    Object.assign(pool[3], { start: 10, position: { x: 2048, y: 100, z: -1000 } });
    Object.assign(pool[7], { start: 10 - SPOUT_LIFE - 1 });
    view.draw(pool, 11, { x: 2048, z: -1024 });
    const mesh = view.object as THREE.Mesh<THREE.InstancedBufferGeometry>;
    expect(mesh.geometry.instanceCount).toBe(1);
    const at = mesh.geometry.getAttribute('iPlace');
    expect([at.getX(0), at.getY(0), at.getZ(0), at.getW(0)]).toEqual([0, 100, 24, 1]);
  });

  it.each([
    ['pictureBook', 102],
    ['watercolor', 100],
  ] as const)('raises the blow by the enlarged head only in the picture book (%s)', (style, height) => {
    const view = createSpouts(lighting(), style);
    const pool = createSpoutPool();
    Object.assign(pool[0], { start: 10, position: { x: 0, y: 100, z: 0 }, swell: { x: 0, y: 2, z: 0 } });
    view.draw(pool, 11, { x: 0, z: 0 });
    const mesh = view.object as THREE.Mesh<THREE.InstancedBufferGeometry>;
    expect(mesh.geometry.getAttribute('iPlace').getY(0)).toBe(height);
  });

  it('hides the mesh while nothing is blowing', () => {
    const view = createSpouts(lighting(), 'realistic');
    view.draw(createSpoutPool(), 0, { x: 0, z: 0 });
    expect(view.object.visible).toBe(false);
  });
});
