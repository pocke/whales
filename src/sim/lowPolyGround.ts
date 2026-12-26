import { clamp, smoothstep } from './math';
import { chunkSize, TEXELS } from './terrainChunk';

/** ローポリの陸のメッシュの格子の間隔 (テクセル数) */
export const LOW_POLY_STRIDE = 8;

/** いちばん細かい段の、描く三角形の 1 辺 (m)。平らな面は、この 2 倍の三角形になる */
const CELL = (LOW_POLY_STRIDE * chunkSize(0)) / TEXELS;

type Height = (x: number, z: number) => number;

/** メッシュの頂点の高さ。terrain.ts の頂点シェーダーの faceted と同じ式 */
function vertex(height: Height, i: number, j: number) {
  let h = height(i * CELL, j * CELL);
  const oddI = i & 1;
  const oddJ = j & 1;
  if (oddI || oddJ) {
    const [a, b] =
      oddI && oddJ
        ? [height((i + 1) * CELL, (j - 1) * CELL), height((i - 1) * CELL, (j + 1) * CELL)]
        : [height((i - oddI) * CELL, (j - oddJ) * CELL), height((i + oddI) * CELL, (j + oddJ) * CELL)];
    const flat = (a + b) / 2;
    h += (Math.min(flat, h + 4) - h) * smoothstep((flat - 2) / 28);
  }
  return h - clamp(h * 0.5, 0, 10);
}

/** 近くのローポリの地面が色を決める点。平らな三角形の中心 */
export function lowPolyFaceCenter(x: number, z: number): [number, number] {
  const face = CELL * 2;
  const i = Math.floor(x / face);
  const j = Math.floor(z / face);
  const third = x / face - i + (z / face - j) < 1 ? 1 / 3 : 2 / 3;
  return [(i + third) * face, (j + third) * face];
}

/** カメラの近くで描かれている、ローポリの地面の高さ。陸は本当の地面より高い所がある */
export function lowPolyGround(height: Height, x: number, z: number) {
  const i = Math.floor(x / CELL);
  const j = Math.floor(z / CELL);
  const u = x / CELL - i;
  const v = z / CELL - j;
  const right = vertex(height, i + 1, j);
  const front = vertex(height, i, j + 1);
  if (u + v < 1) {
    const corner = vertex(height, i, j);
    return corner + (right - corner) * u + (front - corner) * v;
  }
  const corner = vertex(height, i + 1, j + 1);
  return corner + (front - corner) * (1 - u) + (right - corner) * (1 - v);
}
