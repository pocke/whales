import { describe, expect, it } from 'vitest';
import { causticData } from './causticData';

describe('causticData', () => {
  const size = 64;
  const data = causticData(size);
  const at = (x: number, y: number) => data[y * size + x];

  it('continues across its edges', () => {
    let inside = 0;
    let across = 0;
    for (let i = 0; i < size; i++) {
      for (let j = 0; j < size - 1; j++) inside = Math.max(inside, Math.abs(at(j + 1, i) - at(j, i)));
      across = Math.max(across, Math.abs(at(0, i) - at(size - 1, i)), Math.abs(at(i, 0) - at(i, size - 1)));
    }
    expect(across).toBeLessThanOrEqual(inside);
  });

  it('is a thin bright web on a dark ground', () => {
    const bright = [...data].filter((v) => v > 180).length / data.length;
    expect(bright).toBeGreaterThan(0.02);
    expect(bright).toBeLessThan(0.3);
  });
});
