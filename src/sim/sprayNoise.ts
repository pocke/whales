import { clamp, smoothstep } from './math';
import { hash01 } from './random';

/** 周期 cells の値ノイズ。u, v は 0..1 */
function valueNoise(cells: number, seed: number) {
  const lattice = Float32Array.from({ length: cells * cells }, (_, i) => hash01(i, seed * 8));
  return (u: number, v: number) => {
    const x = u * cells;
    const y = v * cells;
    const i = x | 0;
    const j = y | 0;
    const s = smoothstep(x - i);
    const t = smoothstep(y - j);
    const row = (j % cells) * cells;
    const next = ((j + 1) % cells) * cells;
    const left = i % cells;
    const right = (i + 1) % cells;
    const low = lattice[row + left]! + (lattice[row + right]! - lattice[row + left]!) * s;
    const high = lattice[next + left]! + (lattice[next + right]! - lattice[next + left]!) * s;
    return low + (high - low) * t;
  };
}

/** 升目ごとに 1 つ置いた点までの距離 (升目の辺が 1) */
function cellNoise(cells: number, seed: number) {
  const ox = Float32Array.from({ length: cells * cells }, (_, i) => hash01(i, seed * 8 + 1));
  const oy = Float32Array.from({ length: cells * cells }, (_, i) => hash01(i, seed * 8 + 2));
  return (u: number, v: number) => {
    const x = u * cells;
    const y = v * cells;
    const ci = x | 0;
    const cj = y | 0;
    let best = 9;
    for (let j = cj - 1; j <= cj + 1; j++) {
      const row = ((j + cells) % cells) * cells;
      for (let i = ci - 1; i <= ci + 1; i++) {
        const id = row + ((i + cells) % cells);
        const dx = i + ox[id]! - x;
        const dy = j + oy[id]! - y;
        const d = dx * dx + dy * dy;
        if (d < best) best = d;
      }
    }
    return Math.sqrt(best);
  };
}

/**
 * 水しぶきの塊に使う、繰り返せる模様。r: 大小の塊が集まった密度, gb: r の傾き, a: 細かいしずくの粒
 */
export function sprayNoise(size: number) {
  const clumps = new Float32Array(size * size);
  let min = 1;
  let max = 0;
  const [warpU, warpV] = [valueNoise(8, 5), valueNoise(8, 6)];
  const [lumps, knots] = [cellNoise(5, 1), cellNoise(11, 2)];
  const [creases, rough, patchy] = [valueNoise(16, 3), valueNoise(48, 4), valueNoise(12, 9)];
  const [dots, specks] = [cellNoise(36, 7), cellNoise(73, 8)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      // 読む位置をずらして、升目の並びを消す
      const wu = (u + (warpU(u, v) - 0.5) * 0.09 + 1) % 1;
      const wv = (v + (warpV(u, v) - 0.5) * 0.09 + 1) % 1;
      const billow =
        (1 - lumps(wu, wv)) * 0.5 +
        (1 - knots(wu, wv)) * 0.27 +
        Math.abs(creases(wu, wv) * 2 - 1) * 0.13 +
        rough(wu, wv) * 0.1;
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
      const dot = 1 - smoothstep((dots(u, v) - 0.12) / 0.3);
      const speck = 1 - smoothstep((specks(u, v) - 0.1) / 0.3);
      data[o + 3] = clamp(Math.max(dot * patchy(u, v) * 1.5, speck * 0.8), 0, 1) * 255;
    }
  }
  return data;
}
