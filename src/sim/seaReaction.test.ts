import { describe, expect, it } from 'vitest';
import { FOOTPRINT_LIFE, seaFoam, seaHeight, type Footprint } from './seaReaction';

const print = (over: Partial<Footprint> = {}): Footprint => ({ x: 10, z: -4, yaw: 0, radius: 6, strength: 0.8, start: 0, wave: true, ...over });
const at = (f: Footprint, distance: number, age: number) => seaHeight(f, f.x, f.z + distance, age);
/** 中心からの向きに沿って、いちばん高い所までの距離 */
const crest = (f: Footprint, age: number) =>
  Array.from({ length: 200 }, (_, i) => 6 + i * 0.25).reduce((best, d) => (at(f, d, age) > at(f, best, age) ? d : best), 6);

describe('seaHeight', () => {
  it('dents the water where the body went in, then throws up a mound', () => {
    expect(at(print(), 0, 0.3)).toBeLessThan(-0.3);
    const highest = Math.max(...[0.8, 1, 1.2, 1.4, 1.6].map((t) => at(print(), 0, t)));
    expect(highest).toBeGreaterThan(0.2);
  });

  it('sends a ring of waves outwards', () => {
    expect(crest(print(), 8)).toBeGreaterThan(crest(print(), 3) + 8);
  });

  it('calms down by the end of its life', () => {
    for (const d of [0, 5, 20, 60]) expect(Math.abs(at(print(), d, FOOTPRINT_LIFE))).toBeLessThan(0.02);
  });

  it('stays flat where a body only dragged foam along', () => {
    expect(at(print({ wave: false }), 0, 0.3)).toBe(0);
  });

  it('is flat before the splash', () => {
    expect(at(print(), 0, -1)).toBe(0);
  });
});

describe('seaFoam', () => {
  const foam = (age: number, distance = 0) => seaFoam(print(), 10, -4 + distance, age);

  it('leaves foam which stays for tens of seconds and thins out', () => {
    expect(foam(1)).toBeGreaterThan(0.7);
    expect(foam(12)).toBeGreaterThan(0.2);
    expect(foam(12)).toBeLessThan(foam(4));
    expect(foam(FOOTPRINT_LIFE)).toBeLessThan(0.01);
  });

  it('spreads over time', () => {
    expect(foam(10, 9)).toBeGreaterThan(foam(0.3, 9) + 0.1);
  });

  it('is stretched along the body', () => {
    const f = print();
    expect(seaFoam(f, f.x + 8, f.z, 3)).toBeGreaterThan(seaFoam(f, f.x, f.z + 8, 3));
  });
});

describe('the foam which a swimming body drags along', () => {
  const drag = print({ wave: false, radius: 2.2, strength: 0.4 });

  it('is a long streak, so that the marks of a wake run into one another', () => {
    expect(seaFoam(drag, drag.x + 5, drag.z, 1)).toBeGreaterThan(0.2);
    expect(seaFoam(drag, drag.x, drag.z + 5, 1)).toBeLessThan(0.05);
  });

  it('is gone long before the foam of a splash', () => {
    expect(seaFoam(drag, drag.x, drag.z, 10)).toBeLessThan(0.1);
  });
});
