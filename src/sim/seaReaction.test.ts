import { describe, expect, it } from 'vitest';
import { FOOTPRINT_LIFE, foamAmount, seaHeight, type Footprint } from './seaReaction';

const print = (over: Partial<Footprint> = {}): Footprint => ({ x: 10, z: -4, yaw: 0, radius: 6, strength: 0.8, start: 0, wave: true, retired: Infinity, ...over });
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

describe('foamAmount', () => {
  const amount = (age: number, over: Partial<Footprint> = {}) => foamAmount(print(over), age);

  it('leaves foam which stays for tens of seconds and thins out', () => {
    expect(amount(1)).toBeGreaterThan(0.7);
    expect(amount(12)).toBeGreaterThan(0.2);
    expect(amount(12)).toBeLessThan(amount(4));
    expect(amount(FOOTPRINT_LIFE)).toBe(0);
  });

  it('wells up instead of appearing at once', () => {
    expect(amount(0)).toBe(0);
    expect(amount(0.07)).toBeLessThan(amount(0.3));
  });

  it('is gone much sooner behind a swimming body', () => {
    expect(amount(10, { wave: false, strength: 0.4 })).toBeLessThan(0.1);
  });
});
