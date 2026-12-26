import { describe, expect, it } from 'vitest';
import { dashWidening, verticalFov } from './fov';

const halfWidth = (aspect: number) => Math.tan((verticalFov(aspect) * Math.PI) / 360) * aspect;

describe('verticalFov', () => {
  it('leaves landscape and square screens as they were', () => {
    for (const aspect of [1, 4 / 3, 16 / 9, 21 / 9]) expect(verticalFov(aspect)).toBe(50);
  });

  it('keeps enough width on a phone held upright for the whale to fit', () => {
    expect(halfWidth(9 / 16)).toBeCloseTo(0.36);
    expect(halfWidth(390 / 760)).toBeCloseTo(0.36);
  });

  it('stops widening before the picture distorts', () => {
    expect(verticalFov(0.3)).toBe(75);
  });
});

describe('dashWidening', () => {
  it('widens the view by a few degrees as the dash takes hold', () => {
    expect(dashWidening(0, false)).toBe(0);
    expect(dashWidening(1, false)).toBeGreaterThan(4);
    expect(dashWidening(1, false)).toBeLessThanOrEqual(10);
  });

  it('opens a little further on a push of the tail', () => {
    expect(dashWidening(0, false, 1)).toBeGreaterThan(0.5);
    expect(dashWidening(0, false, 1)).toBeLessThanOrEqual(2);
    expect(dashWidening(0, true, 1)).toBe(0);
  });

  it('leaves the view as it is for players who ask for less motion', () => {
    expect(dashWidening(1, true)).toBe(0);
  });
});
