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

  /** (atX, atZ) の格子点だけが 300m で、まわりは 200m の陸 */
  const spike = (atX: number, atZ: number) => (x: number, z: number) => (x === atX && z === atZ ? 300 : 200);

  it('splits each 64 m cell along the same diagonal as the mesh', () => {
    expect(lowPolyGround(spike(0, 0), 16, 16)).toBeCloseTo(242);
    expect(lowPolyGround(spike(0, 0), 48, 48)).toBeCloseTo(192);
  });

  it('flattens the middle of a 128 m face between the ends of its diagonal', () => {
    expect(lowPolyGround(spike(128, 0), 64, 64)).toBeCloseTo(194);
    expect(lowPolyGround(spike(0, 128), 64, 64)).toBeCloseTo(194);
    expect(lowPolyGround(spike(0, 0), 64, 64)).toBeCloseTo(190);
  });

  it('uses the same lattice at negative coordinates', () => {
    expect(lowPolyGround(spike(-256, -256), -240, -240)).toBeCloseTo(242);
    expect(lowPolyGround(spike(-256, -256), -192, -256)).toBeCloseTo(194);
  });

  it('interpolates inside the 64 m triangle that is drawn', () => {
    const slope = (x: number, z: number) => 200 + x + 2 * z;
    expect(lowPolyGround(slope, 300, 500)).toBeCloseTo(slope(300, 500) - 10);
    // 傾いた海の底も、そのまま
    expect(lowPolyGround(slope, -300, -500)).toBeCloseTo(slope(-300, -500));
  });
});
