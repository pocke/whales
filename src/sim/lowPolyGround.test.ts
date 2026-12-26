import { describe, expect, it } from 'vitest';
import { lowPolyGround } from './lowPolyGround';

describe('lowPolyGround', () => {
  it('keeps the seabed where it is', () => {
    expect(lowPolyGround((x, z) => -40 + x * 0.1 - z * 0.05, 33, 17)).toBeCloseTo(-40 + 3.3 - 0.85);
  });

  it('lowers flat land by at most 10 m', () => {
    expect(lowPolyGround(() => 100, 33, 17)).toBeCloseTo(90);
  });

  it('spans a narrow valley with the face of the 128 m triangle', () => {
    // 128m の格子点では 100m、間の頂点では 40m の谷
    const valley = (x: number) => (x % 128 === 0 ? 100 : 40);
    // 間の頂点は本当の高さから 4m まで持ち上がり、そこから 10m 下がる
    expect(lowPolyGround(valley, 64, 0)).toBeCloseTo(34);
    expect(lowPolyGround(valley, 32, 0)).toBeCloseTo((90 + 34) / 2);
  });

  it('interpolates inside the 64 m triangle that is drawn', () => {
    const slope = (x: number, z: number) => 200 + x + 2 * z;
    expect(lowPolyGround(slope, 300, 500)).toBeCloseTo(slope(300, 500) - 10);
    expect(lowPolyGround(slope, -300, -500)).toBeCloseTo(slope(-300, -500));
  });
});
