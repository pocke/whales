import { describe, expect, it } from 'vitest';
import { lostInWater, mayDropFarLand } from './waterSight';

describe('lostInWater', () => {
  const eye = { x: 0, y: -20, z: 0 };

  it('is true for a square whose nearest point is farther than the water lets through', () => {
    expect(lostInWater(eye, 1, 700, -50, 100)).toBe(true);
    expect(lostInWater(eye, 1, -500, -500, 64)).toBe(true);
  });

  it('is false for a square which reaches near the eye', () => {
    expect(lostInWater(eye, 1, 500, 0, 100)).toBe(false);
    expect(lostInWater(eye, 1, -900, -100, 400)).toBe(false);
  });

  it('is false while the near plane can reach above the waves', () => {
    expect(lostInWater({ x: 0, y: -3.5, z: 0 }, 1, 2000, 0, 100)).toBe(false);
    expect(lostInWater({ x: 0, y: -5, z: 0 }, 3, 2000, 0, 100)).toBe(false);
  });
});

describe('mayDropFarLand', () => {
  it('is true only where the far land adds nothing to the picture', () => {
    expect(mayDropFarLand('realistic', 0)).toBe(true);
  });

  it('is false while a sound wave lights the land through the fog', () => {
    expect(mayDropFarLand('realistic', 0.4)).toBe(false);
  });

  it('is false for the styles which draw on the far land or along its edge', () => {
    expect((['pictureBook', 'lowPoly', 'watercolor'] as const).map((style) => mayDropFarLand(style, 0))).toEqual([false, false, false]);
  });
});
