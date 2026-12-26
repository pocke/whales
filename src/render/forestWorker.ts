import { growGrass, growTrees } from '../sim/forest';
import { createTerrain, type Terrain } from '../sim/terrain';
import { buildDetail } from '../sim/terrainDetail';

export type ForestLayer = 'trees' | 'grass';

export type ForestRequest = { seed: number } | { layer: ForestLayer; i: number; j: number };

export interface ForestResult {
  layer: ForestLayer;
  i: number;
  j: number;
  data: Float32Array<ArrayBuffer>;
}

let terrain: Terrain;
const detail = buildDetail();

onmessage = ({ data }: MessageEvent<ForestRequest>) => {
  if ('seed' in data) {
    terrain = createTerrain(data.seed);
    return;
  }
  const { layer, i, j } = data;
  const grow = layer === 'trees' ? growTrees : growGrass;
  const result: ForestResult = { layer, i, j, data: grow(terrain, detail, i, j) };
  postMessage(result, { transfer: [result.data.buffer] });
};
