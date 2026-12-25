import { describe, expect, it } from 'vitest';
import { chunkOffset, patternOffset } from './terrainPlacement';
import { PATTERN_PERIOD } from './terrainWaves';
import { REBASE_DISTANCE } from './world';

describe('placement relative to the moving origin', () => {
  const origins = [
    { x: 0, z: 0 },
    { x: REBASE_DISTANCE * 5001, z: -REBASE_DISTANCE * 3 },
  ];
  const wrap = (v: number) => ((v % PATTERN_PERIOD) + PATTERN_PERIOD) % PATTERN_PERIOD;

  it('keeps every chunk at the same place in the world', () => {
    for (const origin of origins) {
      const offset = chunkOffset({ level: 1, ix: 4999, iz: -7 }, origin);
      expect([offset.x + origin.x, offset.z + origin.z]).toEqual([4999 * 1024, -7 * 1024]);
    }
  });

  it('keeps sea and ground patterns where they are', () => {
    for (const origin of origins) {
      const pattern = patternOffset(origin);
      expect(wrap(5_000_123 - origin.x + pattern.x)).toBe(wrap(5_000_123));
      expect(wrap(-999 - origin.z + pattern.z)).toBe(wrap(-999));
    }
  });
});
