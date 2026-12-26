import { clamp, smoothstep } from './math';
import { random } from './spray';

/** 周期 cells の値ノイズ。u, v は 0..1 */
function value(cells: number, seed: number, u: number, v: number) {
  const x = u * cells;
  const y = v * cells;
  const i = Math.floor(x);
  const j = Math.floor(y);
  const s = smoothstep(x - i);
  const t = smoothstep(y - j);
  const at = (a: number, b: number) => random(seed, (b % cells) * cells + (a % cells), 0);
  const low = at(i, j) + (at(i + 1, j) - at(i, j)) * s;
  const high = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * s;
  return low + (high - low) * t;
}

/** 升目ごとに 1 つ置いた点までの距離 (升目の辺が 1) */
function nearest(cells: number, seed: number, u: number, v: number) {
  const x = u * cells;
  const y = v * cells;
  let best = 9;
  for (let j = Math.floor(y) - 1; j <= Math.floor(y) + 1; j++) {
    for (let i = Math.floor(x) - 1; i <= Math.floor(x) + 1; i++) {
      const id = ((j + cells) % cells) * cells + ((i + cells) % cells);
      const dx = i + random(seed, id, 1) - x;
      const dy = j + random(seed, id, 2) - y;
      best = Math.min(best, dx * dx + dy * dy);
    }
  }
  return Math.sqrt(best);
}

/**
 * 水しぶきの塊に使う、繰り返せる模様。r: もくもくした濃さ, gb: r の傾き, a: 細かいしずくの粒
 */
export function sprayNoise(size: number) {
  const clumps = new Float32Array(size * size);
  let min = 1;
  let max = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      // 読む位置をずらして、升目の並びを消す
      const wu = u + (value(8, 5, u, v) - 0.5) * 0.09 + 1;
      const wv = v + (value(8, 6, u, v) - 0.5) * 0.09 + 1;
      const billow =
        (1 - nearest(5, 1, wu % 1, wv % 1)) * 0.5 +
        (1 - nearest(11, 2, wu % 1, wv % 1)) * 0.27 +
        Math.abs(value(16, 3, wu % 1, wv % 1) * 2 - 1) * 0.13 +
        value(48, 4, wu % 1, wv % 1) * 0.1;
      clumps[y * size + x] = billow;
      min = Math.min(min, billow);
      max = Math.max(max, billow);
    }
  }
  for (let i = 0; i < clumps.length; i++) clumps[i] = (clumps[i]! - min) / (max - min);
  const at = (x: number, y: number) => clumps[((y + size) % size) * size + ((x + size) % size)]!;
  const data = new Uint8Array(size * size * 4);
  const reach = Math.max(1, Math.round(size / 85));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const o = (y * size + x) * 4;
      data[o] = at(x, y) * 255;
      data[o + 1] = clamp(0.5 + (at(x + reach, y) - at(x - reach, y)) * 1.6, 0, 1) * 255;
      data[o + 2] = clamp(0.5 + (at(x, y + reach) - at(x, y - reach)) * 1.6, 0, 1) * 255;
      const u = x / size;
      const v = y / size;
      const dot = 1 - smoothstep(clamp((nearest(36, 7, u, v) - 0.12) / 0.3, 0, 1));
      const speck = 1 - smoothstep(clamp((nearest(73, 8, u, v) - 0.1) / 0.3, 0, 1));
      data[o + 3] = clamp(Math.max(dot * value(12, 9, u, v) * 1.5, speck * 0.8), 0, 1) * 255;
    }
  }
  return data;
}
