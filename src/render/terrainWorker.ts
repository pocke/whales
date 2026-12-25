import { DataUtils } from 'three';
import { createTerrain, type Terrain } from '../sim/terrain';
import { buildChunk, type HeightRange } from '../sim/terrainChunk';
import type { ChunkId } from '../sim/terrainLod';

export type WorkerRequest = { seed: number } | { id: ChunkId };

export interface WorkerResult extends HeightRange {
  id: ChunkId;
  pixels: Uint16Array;
  milliseconds: number;
}

let terrain: Terrain;

onmessage = ({ data }: MessageEvent<WorkerRequest>) => {
  if ('seed' in data) {
    terrain = createTerrain(data.seed);
    return;
  }
  const started = performance.now();
  const { level, ix, iz } = data.id;
  const chunk = buildChunk(terrain, level, ix, iz);
  const pixels = new Uint16Array(chunk.data.length);
  for (let i = 0; i < pixels.length; i++) pixels[i] = DataUtils.toHalfFloat(chunk.data[i]!);
  const result: WorkerResult = {
    id: data.id,
    pixels,
    minHeight: chunk.minHeight,
    maxHeight: chunk.maxHeight,
    milliseconds: performance.now() - started,
  };
  postMessage(result, { transfer: [pixels.buffer] });
};
