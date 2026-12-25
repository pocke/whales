import { describe, expect, it } from 'vitest';
import { verticalFov } from './fov';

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
