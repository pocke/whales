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
    // 中心の升目のどこからでも 150m 以内に入りうる升目は、5×5
    expect(asked).toHaveLength(25);
    expect(new Set(asked).size).toBe(25);
    expect([...ring.cells()]).toHaveLength(25);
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

describe('createCellRing near a corner', () => {
  it('asks for every cell that reaches into the radius', () => {
    const ring = createCellRing<number>(100, 150, 100);
    // (99, 99) から升目 '2,1' の手前の角までは 101 m
    expect(keys(ring.want(99, 99))).toContain('2,1');
    expect(keys(createCellRing<number>(100, 150, 100).want(-1, -1))).toContain('1,0');
  });
});
