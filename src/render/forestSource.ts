import * as THREE from 'three';
import { CANOPY_SIZE, CANOPY_TEXEL, splatCanopy } from '../sim/canopy';
import { createCellRing } from '../sim/cellRing';
import { GRASS_CELL, TREE_CELL } from '../sim/forest';
import type { ForestLayer, ForestRequest, ForestResult } from './forestWorker';
import type { TerrainSource } from './terrainSource';

export const TREE_RADIUS = 1800;
export const GRASS_RADIUS = 140;
const IN_FLIGHT = 3;

function createSource(terrain: TerrainSource) {
  const rings = {
    trees: createCellRing<Float32Array>(TREE_CELL, TREE_RADIUS, IN_FLIGHT),
    grass: createCellRing<Float32Array>(GRASS_CELL, GRASS_RADIUS, IN_FLIGHT),
  };
  const worker = new Worker(new URL('./forestWorker.ts', import.meta.url), { type: 'module' });
  const send = (message: ForestRequest) => worker.postMessage(message);
  send({ seed: terrain.terrain.seed });
  const request = (layer: ForestLayer, x: number, z: number) => {
    for (const { i, j } of rings[layer].want(x, z)) send({ layer, i, j });
  };
  let at = { x: 0, z: 0 };
  worker.onmessage = ({ data }: MessageEvent<ForestResult>) => {
    rings[data.layer].receive(data.i, data.j, data.data);
    request(data.layer, at.x, at.z);
    // 止まった絵 (写真モードなど) も描き直す
    terrain.onChange();
  };
  worker.onerror = (event) => console.error(event.message || 'forest worker failed');

  const map = new Uint8Array(CANOPY_SIZE ** 2);
  const texture = new THREE.DataTexture(map, CANOPY_SIZE, CANOPY_SIZE, THREE.RedFormat);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  /** canopyFrame は xy: 地図の角の位置 (原点からの相対座標), z: 1 / 一辺の長さ */
  const canopy = { canopyMap: { value: texture }, canopyFrame: { value: new THREE.Vector3(0, 0, 1 / (CANOPY_SIZE * CANOPY_TEXEL)) } };
  const corner = { x: 0, z: 0 };

  return {
    rings,
    canopy,
    clearCanopy(x: number, z: number) {
      map.fill(0);
      const half = (CANOPY_SIZE * CANOPY_TEXEL) / 2;
      corner.x = Math.floor(x / CANOPY_TEXEL) * CANOPY_TEXEL - half;
      corner.z = Math.floor(z / CANOPY_TEXEL) * CANOPY_TEXEL - half;
    },
    addCanopy(x: number, z: number, radius: number) {
      splatCanopy(map, x - corner.x, z - corner.z, radius);
    },
    flushCanopy(origin: { x: number; z: number }) {
      canopy.canopyFrame.value.x = corner.x - origin.x;
      canopy.canopyFrame.value.y = corner.z - origin.z;
      texture.needsUpdate = true;
    },
    /** 毎フレーム呼ぶ。座標はワールド座標 */
    stream(x: number, z: number) {
      at = { x, z };
      request('grass', x, z);
      request('trees', x, z);
    },
  };
}

const sources = new WeakMap<TerrainSource, ReturnType<typeof createSource>>();

/** 画風によらず共有する、木と草の配置 */
export function forestSource(terrain: TerrainSource) {
  let source = sources.get(terrain);
  if (!source) sources.set(terrain, (source = createSource(terrain)));
  return source;
}
