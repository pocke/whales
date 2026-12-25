/** 1 辺のます目の数 */
const CELLS = 6;

/** 端がつながる、水面で集まった光の網目。2 番目に近い点との距離の差が小さい所ほど明るい */
export function causticData(size: number): Uint8Array<ArrayBuffer> {
  const jitter = (x: number, y: number, salt: number) => {
    const n = Math.sin((x * 127.1 + y * 311.7) * (salt + 1)) * 43758.5453;
    return 0.1 + 0.8 * (n - Math.floor(n));
  };
  const points = Array.from({ length: CELLS * CELLS }, (_, i) => {
    const x = i % CELLS;
    const y = Math.floor(i / CELLS);
    return [x + jitter(x, y, 0), y + jitter(x, y, 1)];
  });
  const data = new Uint8Array(size * size);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const u = (i / size) * CELLS;
      const v = (j / size) * CELLS;
      let first = Infinity;
      let second = Infinity;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const x = Math.floor(u) + dx;
          const y = Math.floor(v) + dy;
          const [px, py] = points[((y + CELLS) % CELLS) * CELLS + ((x + CELLS) % CELLS)];
          const distance = Math.hypot(px + x - ((x + CELLS) % CELLS) - u, py + y - ((y + CELLS) % CELLS) - v);
          if (distance < first) [first, second] = [distance, first];
          else second = Math.min(second, distance);
        }
      }
      data[j * size + i] = 255 * Math.max(0, 1 - (second - first) * 2.2) ** 3;
    }
  }
  return data;
}
