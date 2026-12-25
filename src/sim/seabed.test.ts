import { describe, expect, it } from 'vitest';
import { createSeabed, stepSeabed, type Seabed } from './seabed';

/** x が正の側は陸、負の側は深さ 20 m の海 */
const coast = (x: number) => (x > 0 ? 5 : -20);
const fill = (seabed: Seabed, x: number, z: number) => {
  for (let i = 0; i < 100; i++) stepSeabed(seabed, x, z);
  return [...seabed.cells.values()].flat();
};

describe('seabed', () => {
  it('stands things on the bed of the sea only', () => {
    const items = fill(createSeabed(coast), 0, 0);
    expect(items.length).toBeGreaterThan(100);
    for (const item of items) {
      expect(item.x).toBeLessThanOrEqual(0);
      expect(item.y).toBe(-20);
    }
  });

  it('puts the same things at the same place again', () => {
    const key = (items: ReturnType<typeof fill>) => items.map((i) => `${i.kind} ${i.x} ${i.z}`).sort();
    expect(key(fill(createSeabed(coast), -500, 30))).toEqual(key(fill(createSeabed(coast), -500, 30)));
  });

  it('asks the terrain for a limited number of places in one step', () => {
    let calls = 0;
    const seabed = createSeabed(() => (calls++, -20));
    stepSeabed(seabed, 0, 0);
    expect(calls).toBeLessThan(200);
  });

  it('forgets what is left far behind', () => {
    const seabed = createSeabed(coast);
    fill(seabed, -500, 0);
    const size = seabed.cells.size;
    fill(seabed, -5000, 0);
    expect(seabed.cells.size).toBeLessThan(size * 2);
  });

  it('tells that its contents changed only when they did', () => {
    const seabed = createSeabed(coast);
    fill(seabed, -500, 0);
    const version = seabed.version;
    stepSeabed(seabed, -500, 0);
    expect(seabed.version).toBe(version);
  });
});
