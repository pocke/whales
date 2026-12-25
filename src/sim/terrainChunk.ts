import type { Terrain } from './terrain';

/** レベル 0 のチャンクの 1 辺。レベルが 1 上がるごとに 2 倍になる */
export const BASE_SIZE = 512;
/** 1 チャンクのテクスチャのマス目の数 */
export const TEXELS = 64;
export const SAMPLES = TEXELS + 1;

export const chunkSize = (level: number) => BASE_SIZE * 2 ** level;

export interface HeightRange {
  minHeight: number;
  maxHeight: number;
}

export interface ChunkData extends HeightRange {
  /** 行 (z) 優先で並ぶ (高さ, 法線 x, 法線 z, 湿り気) */
  data: Float32Array;
}

export function buildChunk(terrain: Terrain, level: number, ix: number, iz: number): ChunkData {
  const size = chunkSize(level);
  const texel = size / TEXELS;
  const x0 = ix * size;
  const z0 = iz * size;
  // 端の法線も中央差分で求められるように、1 周外側まで高さを取る
  const stride = SAMPLES + 2;
  const heights = new Float64Array(stride * stride);
  for (let j = 0; j < stride; j++) {
    for (let i = 0; i < stride; i++) {
      heights[j * stride + i] = terrain.height(x0 + (i - 1) * texel, z0 + (j - 1) * texel);
    }
  }
  const data = new Float32Array(SAMPLES * SAMPLES * 4);
  let minHeight = Infinity;
  let maxHeight = -Infinity;
  for (let j = 0; j < SAMPLES; j++) {
    for (let i = 0; i < SAMPLES; i++) {
      const at = (j + 1) * stride + i + 1;
      const out = (j * SAMPLES + i) * 4;
      data[out] = heights[at]!;
      const dx = heights[at - 1]! - heights[at + 1]!;
      const dz = heights[at - stride]! - heights[at + stride]!;
      const length = Math.hypot(dx, 2 * texel, dz);
      data[out + 1] = dx / length;
      data[out + 2] = dz / length;
      data[out + 3] = terrain.moisture(x0 + i * texel, z0 + j * texel);
      // Float32 に丸めた後の値で範囲を取る
      minHeight = Math.min(minHeight, data[out]!);
      maxHeight = Math.max(maxHeight, data[out]!);
    }
  }
  return { data, minHeight, maxHeight };
}
