// 水彩紙の凹凸。繰り返して貼れるノイズを 2 枚、RG に詰める
import { smoothstep } from './math';
import { hash01 } from './random';

/** 紙のテクスチャ 1 枚が覆う長さの、画面の短い辺に対する割合 */
export const PAPER_TILE = 0.6;

export function paperRepeat(width: number, height: number) {
  const tile = Math.min(width, height) * PAPER_TILE;
  return { x: width / tile, y: height / tile };
}

/** 格子ごとの向きから作る勾配ノイズ。値ノイズより升目が目立たない */
function gradientNoise(cells: number, seed: number) {
  const gradients = Float32Array.from({ length: cells * cells * 2 }, (_, i) => {
    const angle = hash01(i >> 1, seed) * Math.PI * 2;
    return i & 1 ? Math.sin(angle) : Math.cos(angle);
  });
  return (u: number, v: number) => {
    const x = (((u % 1) + 1) % 1) * cells;
    const y = (((v % 1) + 1) % 1) * cells;
    const i = Math.floor(x);
    const j = Math.floor(y);
    const dot = (di: number, dj: number) => {
      const k = (((j + dj) % cells) * cells + ((i + di) % cells)) * 2;
      return gradients[k]! * (x - i - di) + gradients[k + 1]! * (y - j - dj);
    };
    const s = smoothstep(x - i);
    const top = dot(0, 0) + (dot(1, 0) - dot(0, 0)) * s;
    const bottom = dot(0, 1) + (dot(1, 1) - dot(0, 1)) * s;
    return top + (bottom - top) * smoothstep(y - j);
  };
}

/** 値を順位の割合に置き換えて、分布を 0〜255 の一様にする。26 万テクセルを並べ替えると遅いので、度数で数える */
function equalize(values: Float32Array) {
  const BINS = 4096;
  let min = Infinity;
  let max = -Infinity;
  for (const value of values) {
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  const bins = Uint16Array.from(values, (value) => Math.min(BINS - 1, ((value - min) / (max - min)) * BINS));
  const below = new Float64Array(BINS);
  for (const bin of bins) below[bin]!++;
  for (let i = 1; i < BINS; i++) below[i]! += below[i - 1]!;
  return Uint8Array.from(bins, (bin) => Math.round(((below[bin]! - below[0]!) / (values.length - below[0]!)) * 255));
}

/** R: 紙の凹凸の高さ (荒目)、G: 繊維より細かいざらつき */
export function paperData(size: number): Uint8Array<ArrayBuffer> {
  const layer = (texels: number, seed: number) => gradientNoise(size / texels, seed);
  const height = [layer(32, 1), layer(16, 2), layer(8, 3), layer(4, 4)] as const;
  const warp = [layer(32, 5), layer(32, 6)] as const;
  const grain = [layer(4, 7), layer(2, 8)] as const;
  const fill = (sample: (u: number, v: number) => number) => {
    const values = new Float32Array(size * size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) values[y * size + x] = sample(x / size, y / size);
    }
    return equalize(values);
  };
  // 座標を大きく歪めて、大きさの違うくぼみが不規則につながる形にする
  const reach = 9 / size;
  const heights = fill((u, v) => {
    const x = u + warp[0](u, v) * reach;
    const y = v + warp[1](u, v) * reach;
    return height[0](x, y) * 0.35 + height[1](x, y) * 0.45 + height[2](x, y) * 0.45 + height[3](x, y) * 0.25;
  });
  const grains = fill((u, v) => grain[0](u + warp[1](u, v) * reach, v) + grain[1](u, v + warp[0](u, v) * reach) * 0.6);
  const data = new Uint8Array(size * size * 2);
  for (let i = 0; i < size * size; i++) {
    data[i * 2] = heights[i]!;
    data[i * 2 + 1] = grains[i]!;
  }
  return data;
}
