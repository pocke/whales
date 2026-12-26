import { describe, expect, it } from 'vitest';
import { createCellRing } from './cellRing';

const keys = (cells: { i: number; j: number }[]) => cells.map(({ i, j }) => `${i},${j}`);

describe('createCellRing', () => {
  it('asks for the cells around a point from the nearest one, a few at a time', () => {
    const ring = createCellRing<number>(100, 150, 3);
    expect(keys(ring.want(50, 50))).toEqual(['0,0', expect.any(String), expect.any(String)]);
    expect(ring.want(50, 50)).toEqual([]);
  });

  it('asks for more as the answers arrive, until the ring is full', () => {
    const ring = createCellRing<number>(100, 150, 3);
    const asked: string[] = [];
    for (let cells = ring.want(50, 50); cells.length; cells = ring.want(50, 50)) {
      for (const { i, j } of cells) ring.receive(i, j, 1);
      asked.push(...keys(cells));
    }
    // 中心から 150m 以内にある升目は、3×3 の 9 個と、その外の辺の 4 個
    expect(asked).toHaveLength(13);
    expect(new Set(asked).size).toBe(13);
    expect([...ring.cells()]).toHaveLength(13);
  });

  it('forgets cells left far behind', () => {
    const ring = createCellRing<number>(100, 150, 100);
    for (const { i, j } of ring.want(50, 50)) ring.receive(i, j, 1);
    const version = ring.version;
    ring.want(10_050, 50);
    expect([...ring.cells()]).toEqual([]);
    expect(ring.version).toBeGreaterThan(version);
  });
});
