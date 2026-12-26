import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QUALITY } from '../settings/quality';
import { createForest } from './forest';
import { createLighting } from './material';
import { createRiftClip } from './riftClip';
import type { TerrainSource } from './terrainSource';

afterEach(() => void vi.unstubAllGlobals());

describe('createForest', () => {
  // 裂け目の面は無限に広いので、陸の物まで切ると窓の外で面の奥にある木が消える。地形と同じく切らない
  it('裂け目の面で木と草を切らない', () => {
    vi.stubGlobal('Worker', class { postMessage() {} });
    const terrain = { terrain: { seed: 1 }, onChange() {} } as unknown as TerrainSource;
    const lighting = { ...createLighting('realistic'), ...createRiftClip() };
    const meshes = createForest(lighting, 'realistic', terrain, () => QUALITY.high).object.children as THREE.Mesh<
      THREE.BufferGeometry,
      THREE.ShaderMaterial
    >[];
    expect(meshes.length).toBeGreaterThan(0);
    for (const mesh of meshes) expect(mesh.material.fragmentShader).not.toContain('riftKept(vWorld)');
  });
});
