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

  return {
    rings,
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
