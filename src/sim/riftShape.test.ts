import { describe, expect, it } from 'vitest';
import { riftCracks, riftOutline } from './riftShape';

const radius = ([x, y]: readonly [number, number]) => Math.hypot(x, y);

describe('riftOutline', () => {
  it('always covers three quarters of the ellipse, so the camera can pass inside it', () => {
    const points = riftOutline(3);
    for (let i = 0; i < points.length; i++) {
      const [ax, ay] = points[i];
      const [bx, by] = points[(i + 1) % points.length];
      for (let t = 0; t <= 1; t += 0.25) expect(Math.hypot(ax + (bx - ax) * t, ay + (by - ay) * t)).toBeGreaterThan(0.75);
      expect(radius(points[i])).toBeLessThan(1.3);
    }
  });

  it('goes once around counterclockwise', () => {
    const points = riftOutline(3);
    let turned = 0;
    points.forEach(([x, y], i) => {
      const [nx, ny] = points[(i + 1) % points.length];
      const step = Math.atan2(x * ny - y * nx, x * nx + y * ny);
      expect(step).toBeGreaterThan(0);
      turned += step;
    });
    expect(turned).toBeCloseTo(2 * Math.PI);
  });

  it('is jagged, not round', () => {
    const radii = riftOutline(3).map(radius);
    const jumps = radii.filter((r, i) => Math.abs(r - radii[(i + 1) % radii.length]) > 0.04);
    expect(jumps.length).toBeGreaterThan(radii.length / 4);
  });

  it('depends only on the seed', () => {
    expect(riftOutline(3)).toEqual(riftOutline(3));
    expect(riftOutline(4)).not.toEqual(riftOutline(3));
  });
});

describe('riftCracks', () => {
  it('has no long straight stretch where cracks run along the bottom', () => {
    for (let seed = 0; seed < 200; seed++) {
      for (const crack of riftCracks(seed, riftOutline(seed))) {
        for (let i = 1; i < crack.length; i++) {
          expect(Math.hypot(crack[i][0] - crack[i - 1][0], crack[i][1] - crack[i - 1][1]), `seed ${seed}`).toBeLessThan(0.7);
        }
      }
    }
  });

  it('runs outward from points on the outline', () => {
    const outline = riftOutline(3);
    const cracks = riftCracks(3, outline);
    expect(cracks.length).toBeGreaterThan(8);
    const trunks = cracks.filter((crack) => outline.some(([x, y]) => x === crack[0][0] && y === crack[0][1]));
    expect(trunks.length).toBeGreaterThan(5);
    for (const crack of trunks) expect(radius(crack[crack.length - 1])).toBeGreaterThan(radius(crack[0]) + 0.1);
  });
});
