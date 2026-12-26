import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QUALITY } from '../settings/quality';
import { GRASS_CELL, GRASS_STRIDE, TREE_CELL, TREE_STRIDE } from '../sim/forest';
import type { World } from '../sim/world';
import { createForest } from './forest';
import type { ForestRequest } from './forestWorker';
import { createLighting } from './material';
import { noiseLattice } from './noiseLattice';
import { createRiftClip } from './riftClip';
import { createTerrainView } from './terrain';
import type { TerrainSource } from './terrainSource';

afterEach(() => void vi.unstubAllGlobals());

type Cell = Exclude<ForestRequest, { seed: number }>;
type Mesh = THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;

/** 升目に perSide × perSide 本を格子に並べる。rank は全部同じ */
function trees({ i, j }: Cell, perSide: number, rank: number) {
  const data = new Float32Array(perSide ** 2 * TREE_STRIDE);
  for (let n = 0; n < perSide ** 2; n++) {
    const x = (i + ((n % perSide) + 0.5) / perSide) * TREE_CELL;
    const z = (j + (Math.floor(n / perSide) + 0.5) / perSide) * TREE_CELL;
    data.set([x, z, 0, 0, 10, 1, 0.5, rank], n * TREE_STRIDE);
  }
  return data;
}

/** 升目に傾きの違う草を 2 本。2 本とも升目の中ほどに置く */
const grass = ({ i, j }: Cell) => {
  const data = new Float32Array(2 * GRASS_STRIDE);
  const x = (i + 0.5) * GRASS_CELL;
  const z = (j + 0.5) * GRASS_CELL;
  data.set([x, z, 0, 0, 1, 0.1, 0.25, 0.5, 0.75]);
  data.set([x + 1, z, 0, 0, 1, 0.1, -0.25, -0.5, -0.75], GRASS_STRIDE);
  return data;
};

function setup({ perSide = 2, rank = 0.1, detail = 1 } = {}) {
  const asked: Cell[] = [];
  let worker!: { onmessage(event: { data: unknown }): void };
  vi.stubGlobal(
    'Worker',
    class {
      onmessage = () => {};
      constructor() {
        worker = this;
      }
      postMessage(message: ForestRequest) {
        if (!('seed' in message)) asked.push(message);
      }
    },
  );
  let seconds = 0;
  vi.stubGlobal('performance', { now: () => seconds * 1000 });
  const onChange = vi.fn();
  const terrain = { terrain: { seed: 1 }, onChange, onError() {} } as unknown as TerrainSource;
  const lighting = { ...createLighting('realistic'), ...createRiftClip() };
  const forest = createForest(lighting, 'realistic', terrain, () => ({ ...QUALITY.high, detail }));
  const camera = new THREE.PerspectiveCamera();
  const world = { origin: { x: 0, z: 0 }, time: 0 } as World;
  const meshes = forest.object.children as Mesh[];
  const [near, far, tufts] = [meshes.slice(0, 4), meshes[4]!, meshes[5]!];
  /** カメラをワールド座標 (x, y, z) に置いて 1 フレーム進める */
  const frame = (x = 0, y = 50, z = 0) => {
    seconds += 1;
    camera.position.set(x - world.origin.x, y, z - world.origin.z);
    forest.update(world, camera, []);
  };
  const arrive = () => {
    for (let cell = asked.shift(); cell; cell = asked.shift()) {
      worker.onmessage({ data: { ...cell, data: cell.layer === 'trees' ? trees(cell, perSide, rank) : grass(cell) } });
    }
  };
  /** 届いた升目を全部並べ終える */
  const settle = (x = 0, y = 50, z = 0) => {
    frame(x, y, z);
    arrive();
    for (let i = 0; i < 4; i++) frame(x, y, z);
  };
  /** 並んだ木のワールド座標 (x, z) */
  const places = (mesh: Mesh) => {
    const place = mesh.geometry.getAttribute('iPlace');
    return Array.from({ length: mesh.geometry.instanceCount }, (_, i) => ({
      x: place.getX(i) + world.origin.x,
      z: place.getZ(i) + world.origin.z,
    }));
  };
  const canopy = () => {
    const { canopyMap, canopyFrame } = far.material.uniforms;
    const data = (canopyMap!.value as THREE.DataTexture).image.data as Uint8Array;
    const { version } = canopyMap!.value as THREE.DataTexture;
    return { shaded: data.reduce((sum, value) => sum + Number(value > 0), 0), version, corner: canopyFrame!.value as THREE.Vector3 };
  };
  return { forest, world, meshes, near, far, tufts, frame, arrive, settle, places, canopy, asked, onChange };
}

describe('createForest', () => {
  it('reads the leaf patterns from a texture instead of hashing them per pixel', () => {
    for (const mesh of setup().meshes) {
      expect(mesh.material.uniforms.noiseLattice!.value).toBe(noiseLattice());
      expect(mesh.material.fragmentShader.split('void main')[1]).not.toContain('noise3(');
    }
  });

  it('draws after the sea and before the terrain it hides', () => {
    const forest = setup().meshes;
    const source = { terrain: { seed: 1 }, splitFactor: 3, capacity: 4, draw: [], heights: new THREE.DataArrayTexture(), detail: new THREE.Texture() } as unknown as TerrainSource;
    // 海、陸の順に並ぶ
    const [sea, ...land] = createTerrainView(createLighting('realistic'), 'realistic', source).object.children.map((child) => {
      const orders: number[] = [];
      child.traverse((object) => (object as THREE.Mesh).isMesh && orders.push(object.renderOrder));
      return orders;
    });
    expect(sea!.length * land.length).toBeGreaterThan(0);
    for (const mesh of forest) {
      expect(mesh.renderOrder).toBeGreaterThan(Math.max(...sea!));
      expect(mesh.renderOrder).toBeLessThan(Math.min(...land.flat()));
    }
  });

  // 裂け目の面は無限に広いので、陸の物まで切ると窓の外で面の奥にある木が消える。地形と同じく切らない
  it('does not cut trees and grass by the rift plane', () => {
    for (const mesh of setup().meshes) expect(mesh.material.fragmentShader).not.toContain('riftKept(vWorld)');
  });

  it('hands each tuft the slope of its own ground', () => {
    const { settle, tufts } = setup();
    settle();
    const ground = tufts.geometry.getAttribute('iGround') as THREE.BufferAttribute;
    expect([ground.getX(0), ground.getY(0), ground.getZ(0)]).toEqual([0.25, 0.5, 0.75]);
    expect([ground.getX(1), ground.getY(1), ground.getZ(1)]).toEqual([-0.25, -0.5, -0.75]);
  });

  it('drops the farthest trees, not the latest to arrive, when the trees do not fit', () => {
    const { settle, places, far } = setup({ perSide: 32 });
    settle(0);
    // 3000 m 先へ飛ぶと、行く手の升目は後から届く
    settle(3000);
    expect(far.geometry.instanceCount).toBe((far.geometry.getAttribute('iPlace') as THREE.BufferAttribute).count);
    const reached = places(far).filter(({ x, z }) => Math.hypot(x - 3000, z) < 600);
    // 400 m から 600 m の輪の木は、8 m 間隔のまま全部残る
    expect(reached.length).toBeGreaterThan((Math.PI * (600 ** 2 - 400 ** 2)) / (TREE_CELL / 32) ** 2);
  });

  it('does not spend room on trees the shader hides', () => {
    const { settle, places, far } = setup({ rank: 0.9 });
    settle();
    const farthest = Math.max(...places(far).map(({ x, z }) => Math.hypot(x, z)));
    expect(farthest).toBeLessThan(800);
  });

  it('places fewer near trees at a lower detail', () => {
    const { settle, near } = setup({ rank: 0.6, detail: 0.4 });
    settle();
    expect(near.reduce((sum, mesh) => sum + mesh.geometry.instanceCount, 0)).toBe(0);
  });

  it('casts no shadow for trees dropped by the detail', () => {
    const { settle, canopy } = setup({ rank: 0.6, detail: 0.4 });
    settle();
    expect(canopy().shaded).toBe(0);
  });

  it('moves the grass and the shadows with the origin in the same frame', () => {
    const { settle, frame, world, places, tufts, canopy } = setup();
    settle();
    const before = places(tufts);
    const corner = canopy().corner.x;
    world.origin = { x: 1024, z: 0 };
    frame();
    expect(places(tufts)).toEqual(before);
    expect(canopy().corner.x).toBe(corner - 1024);
  });

  it('redraws the canopy map once per 128 m, not every time a cell crosses its edge', () => {
    const { settle, frame, canopy } = setup();
    // 先に行く手の升目まで全部届けておく
    for (let x = 0; x <= 1280; x += 256) settle(x);
    settle(0);
    const { version } = canopy();
    for (let x = 16; x <= 1280; x += 16) frame(x);
    expect(canopy().version - version).toBeLessThanOrEqual(10);
  });

  // 呼び出し元は描いた直後に描き直しの要求を消すので、描いている最中に頼むと落ちる
  it('asks for a redraw only after the frame that left cells unplaced', async () => {
    const { frame, arrive, onChange } = setup();
    frame();
    arrive();
    onChange.mockClear();
    frame();
    expect(onChange).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(onChange).toHaveBeenCalled();
  });

  it('keeps streaming under water', () => {
    const { frame, asked } = setup();
    frame(0, -50);
    expect(asked.length).toBeGreaterThan(0);
  });
});
