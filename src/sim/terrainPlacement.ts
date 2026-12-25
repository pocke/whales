import { chunkSize } from './terrainChunk';
import type { ChunkId } from './terrainLod';
import { PATTERN_PERIOD } from './terrainWaves';

interface Origin {
  x: number;
  z: number;
}

/** チャンクの角の、原点からの相対座標 */
export const chunkOffset = ({ level, ix, iz }: ChunkId, origin: Origin) => ({
  x: ix * chunkSize(level) - origin.x,
  z: iz * chunkSize(level) - origin.z,
});

const wrap = (v: number) => ((v % PATTERN_PERIOD) + PATTERN_PERIOD) % PATTERN_PERIOD;

/** 相対座標に足すと、原点を移動しても模様が動かない座標になる */
export const patternOffset = (origin: Origin) => ({ x: wrap(origin.x), z: wrap(origin.z) });
