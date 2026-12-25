import { describe, expect, it } from 'vitest';
import { spatialize } from './spatial';

// yaw = 0 は +x を向く。右は +z
const listener = { position: { x: 0, y: 100, z: 0 }, yaw: 0 };
const at = (x: number, z: number) => spatialize(listener, { x, y: 100, z });

describe('spatialize', () => {
  it('gets quieter, more muffled and more reverberant with distance', () => {
    const [near, middle, far] = [at(50, 0), at(500, 0), at(2500, 0)];
    expect(near.gain).toBeGreaterThan(middle.gain);
    expect(middle.gain).toBeGreaterThan(far.gain);
    expect(near.cutoff).toBeGreaterThan(middle.cutoff);
    expect(middle.cutoff).toBeGreaterThan(far.cutoff);
    expect(near.reverb).toBeLessThan(far.reverb);
  });

  it('never exceeds unit gain and stays audible far away', () => {
    expect(at(0, 0).gain).toBe(1);
    expect(at(3000, 0).gain).toBeGreaterThan(0.01);
    expect(at(3000, 0).cutoff).toBeGreaterThanOrEqual(600);
  });

  it('pans to the side of the source relative to the heading', () => {
    expect(at(0, 100).pan).toBeGreaterThan(0.5);
    expect(at(0, -100).pan).toBeLessThan(-0.5);
    expect(at(100, 0).pan).toBeCloseTo(0);
    const turned = spatialize({ ...listener, yaw: Math.PI }, { x: 0, y: 100, z: 100 });
    expect(turned.pan).toBeLessThan(-0.5);
  });

  it('muffles sounds from behind', () => {
    expect(at(-200, 0).cutoff).toBeLessThan(at(200, 0).cutoff);
  });
});
