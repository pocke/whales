import { describe, expect, it } from 'vitest';
import { sprayNoise } from './sprayNoise';

const SIZE = 64;
const data = sprayNoise(SIZE);
const channel = (c: number, x: number, y: number) => data[(y * SIZE + x) * 4 + c]!;

/** 隣り合う列の差の平均 */
const step = (c: number, a: number, b: number) =>
  Array.from({ length: SIZE }, (_, i) => Math.abs(channel(c, a, i) - channel(c, b, i)) + Math.abs(channel(c, i, a) - channel(c, i, b))).reduce((s, v) => s + v) / (SIZE * 2);

describe('sprayNoise', () => {
  it('wraps around without a seam', () => {
    for (const c of [0, 3]) expect(step(c, SIZE - 1, 0)).toBeLessThan(step(c, 20, 21) * 1.8);
  });

  it('uses the whole range for the clumps and leaves the grain mostly empty', () => {
    const of = (c: number) => Array.from({ length: SIZE * SIZE }, (_, i) => data[i * 4 + c]!);
    expect(Math.min(...of(0))).toBeLessThan(20);
    expect(Math.max(...of(0))).toBeGreaterThan(235);
    expect(of(3).filter((v) => v < 40).length).toBeGreaterThan(SIZE * SIZE * 0.3);
  });
});
