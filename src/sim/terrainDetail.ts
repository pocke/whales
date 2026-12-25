export const DETAIL_SIZE = 256;

function lattice(period: number, salt: number) {
  let state = salt;
  const values = Array.from({ length: period * period }, () => {
    state = (Math.imul(state, 1664525) + 1013904223) | 0;
    return (state >>> 0) / 4294967296;
  });
  return (x: number, y: number) => values[(y % period) * period + (x % period)]!;
}

/** 継ぎ目なく並ぶ値ノイズの fbm */
function tileableNoise(salt: number) {
  const layers = [8, 16, 32, 64].map((period, i) => ({ period, amplitude: 0.5 ** i, value: lattice(period, salt + i) }));
  return (u: number, v: number) => {
    let sum = 0;
    let total = 0;
    for (const { period, amplitude, value } of layers) {
      const x = u * period;
      const y = v * period;
      const i = Math.floor(x);
      const j = Math.floor(y);
      const fx = (x - i) * (x - i) * (3 - 2 * (x - i));
      const fy = (y - j) * (y - j) * (3 - 2 * (y - j));
      const top = value(i, j) + (value(i + 1, j) - value(i, j)) * fx;
      const bottom = value(i, j + 1) + (value(i + 1, j + 1) - value(i, j + 1)) * fx;
      sum += amplitude * (top + (bottom - top) * fy);
      total += amplitude;
    }
    return sum / total;
  };
}

/** RGBA の順に (ノイズ A, ノイズ B, A の x 方向の傾き, A の y 方向の傾き)。傾きは 128 が 0 */
export function buildDetail() {
  const size = DETAIL_SIZE;
  const channels = [7, 1234].map((salt) => {
    const noise = tileableNoise(salt);
    const values = Float64Array.from({ length: size * size }, (_, i) => noise((i % size) / size, Math.floor(i / size) / size));
    let min = Infinity;
    let max = -Infinity;
    for (const v of values) {
      min = Math.min(min, v);
      max = Math.max(max, v);
    }
    return values.map((v) => (v - min) / (max - min));
  });
  const a = channels[0]!;
  const data = new Uint8Array(size * size * 4);
  const wrap = (v: number) => (v + size) % size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const dx = a[y * size + wrap(x + 1)]! - a[y * size + wrap(x - 1)]!;
      const dy = a[wrap(y + 1) * size + x]! - a[wrap(y - 1) * size + x]!;
      data[i * 4] = Math.round(a[i]! * 255);
      data[i * 4 + 1] = Math.round(channels[1]![i]! * 255);
      data[i * 4 + 2] = Math.max(0, Math.min(255, Math.round(128 + dx * 600)));
      data[i * 4 + 3] = Math.max(0, Math.min(255, Math.round(128 + dy * 600)));
    }
  }
  return data;
}
