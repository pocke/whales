import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { createWorld } from '../sim/world';
import { createLighting } from './material';
import { createTerrainView } from './terrain';
import type { TerrainSource } from './terrainSource';
import type { StyleId } from './style';

// 本物は Worker で木の位置を計算する
vi.mock('./forestSource', () => ({ forestSource: () => ({ canopy: {} }) }));

/** 目から 1.3 km 先の、全部が海の底にあるチャンクが 1 つ */
const source = {
  splitFactor: 3,
  capacity: 4,
  draw: [{ level: 0, ix: 20, iz: 0, slot: 0, minHeight: -50, maxHeight: -40 }],
  heights: new THREE.DataArrayTexture(),
  detail: new THREE.Texture(),
} as unknown as TerrainSource;

function viewOf(style: StyleId) {
  const lighting = createLighting(style);
  const view = createTerrainView(lighting, style, source);
  const drawn = (depth: number) => {
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 2, 40000);
    camera.position.set(0, -depth, 0);
    camera.lookAt(100, -depth, 0);
    camera.updateMatrixWorld();
    const land = view.object.children.at(-1) as THREE.Mesh<THREE.InstancedBufferGeometry>;
    land.onBeforeRender(null!, null!, camera, land.geometry, land.material as THREE.Material, null!);
    return land.geometry.instanceCount;
  };
  return { lighting, view, drawn };
}

describe('the land under water', () => {
  it('is left out when far, except in a style which shows it and while a sound wave runs', () => {
    const real = viewOf('realistic');
    const book = viewOf('pictureBook');
    real.view.update(createWorld());
    // ゲームでは abilityFx が毎フレーム、波の強さ (出ていなければ 0) を入れる
    real.lighting.echoAim.value.w = 0;
    book.lighting.echoAim.value.w = 0;
    expect(real.drawn(20)).toBe(0);
    expect(book.drawn(20)).toBe(1);
    real.lighting.echoAim.value.w = 0.5;
    expect(real.drawn(20)).toBe(1);
  });

  it('measures the depth against the waves of its own sea, though another style was updated after it', () => {
    const world = createWorld();
    const real = viewOf('realistic');
    real.view.update(world);
    real.lighting.echoAim.value.w = 0;
    const threshold = real.lighting.waveReach.value + 7.5;
    viewOf('pictureBook').view.update(world);
    expect(real.drawn(threshold - 0.2)).toBe(1);
    expect(real.drawn(threshold + 0.2)).toBe(0);
  });
});

describe('the land anisotropy', () => {
  const landDetail = (style: StyleId) =>
    ((viewOf(style).view.object.children.at(-1) as THREE.Mesh).material as THREE.ShaderMaterial).uniforms['detailMap']!.value as THREE.Texture;

  it('is lowered for the realistic land on a copy, which leaves the texture of the sea as it was', () => {
    source.detail.anisotropy = 4;
    const copy = landDetail('realistic');
    expect(copy).not.toBe(source.detail);
    expect(copy.anisotropy).toBe(2);
    expect(source.detail.anisotropy).toBe(4);
    expect(landDetail('pictureBook')).toBe(source.detail);
  });
});
