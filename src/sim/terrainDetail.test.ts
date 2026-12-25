import { describe, expect, it } from 'vitest';
import { buildDetail, DETAIL_SIZE } from './terrainDetail';

describe('detail texture', () => {
  const data = buildDetail();
  const at = (x: number, y: number, c: number) => data[(y * DETAIL_SIZE + x) * 4 + c]!;

  it('tiles without a seam', () => {
    const step = (a: (k: number) => number, b: (k: number) => number) =>
      Array.from({ length: DETAIL_SIZE }, (_, k) => Math.abs(a(k) - b(k))).reduce((s, v) => s + v, 0);
    for (const c of [0, 1]) {
      const last = DETAIL_SIZE - 1;
      const inside = step((k) => at(100, k, c), (k) => at(101, k, c));
      expect(step((k) => at(last, k, c), (k) => at(0, k, c))).toBeLessThan(inside * 1.5);
    }
  });

  it('uses most of the value range, and stores the slope of the first channel', () => {
    const first = Array.from({ length: DETAIL_SIZE * DETAIL_SIZE }, (_, i) => data[i * 4]!);
    expect(Math.min(...first)).toBeLessThan(50);
    expect(Math.max(...first)).toBeGreaterThan(205);
    const rising = at(11, 20, 0) - at(9, 20, 0);
    expect(Math.sign(at(10, 20, 2) - 128)).toBe(Math.sign(rising));
  });
});
