import { describe, expect, it } from 'vitest';
import { BIRD_MARK, storybookBirdGeometry } from './storybookBird';

const geometry = storybookBirdGeometry();
const points = Array.from({ length: geometry.getAttribute('position').count }, (_, i) => ({
  x: geometry.getAttribute('position').getX(i),
  y: geometry.getAttribute('position').getY(i),
  z: geometry.getAttribute('position').getZ(i),
  wing: geometry.getAttribute('wing').getX(i),
  mark: geometry.getAttribute('mark').getX(i),
}));
const range = (values: number[]) => Math.max(...values) - Math.min(...values);

describe('the picture book bird', () => {
  it('holds its head above its back, so that it shows from behind', () => {
    const top = (from: number, to: number) => Math.max(...points.filter((p) => p.wing === 0 && p.x > from && p.x < to).map((p) => p.y));
    expect(top(0.6, 1.2)).toBeGreaterThan(top(-0.6, 0) + 0.2);
  });

  it('has a beak in front and an eye on each side of the head', () => {
    const beak = points.filter((p) => p.mark === BIRD_MARK.beak);
    expect(Math.max(...beak.map((p) => p.x))).toBe(Math.max(...points.map((p) => p.x)));
    const pupils = points.filter((p) => p.mark === BIRD_MARK.pupil);
    expect(pupils.some((p) => p.z > 0.2)).toBe(true);
    expect(pupils.some((p) => p.z < -0.2)).toBe(true);
  });

  it('keeps its wings broad to the tips, facing the whale behind', () => {
    // カメラは鳥とほぼ同じ高さから後ろに付くので、水平な翼は線にしか見えない
    const outer = points.filter((p) => p.wing > 0.6 && p.z > 0);
    expect(range(outer.map((p) => p.y))).toBeGreaterThan(0.5);
    // 立てすぎると、真下から見上げたときに線になる
    expect(range(outer.map((p) => p.x))).toBeGreaterThan(0.6);
  });

  it('spreads its tail like a fan', () => {
    const tail = points.filter((p) => p.wing === 0 && p.x < -0.9);
    expect(range(tail.map((p) => p.z))).toBeGreaterThan(0.8);
  });

  it('moves only its wings when it flaps', () => {
    for (const p of points) {
      if (Math.abs(p.z) <= 0.3 || (p.mark !== BIRD_MARK.body && p.mark !== BIRD_MARK.tip)) expect(p.wing).toBe(0);
    }
    expect(Math.max(...points.map((p) => p.wing))).toBeCloseTo(1);
  });
});
