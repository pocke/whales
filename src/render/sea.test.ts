import { describe, expect, it } from 'vitest';
import { PATTERN_PERIOD } from '../sim/terrainWaves';
import { WAVE_READS } from './realisticSea';
import realistic from './realisticSea.ts?raw';
import source from './sea.ts?raw';

/** 回転させて繰り返し模様を読んでいる所の、行列と繰り返しの幅 */
function turnedReads() {
  const numbers = (list: string) => list.split(',').map(Number);
  const inline = [...source.matchAll(/mat2\(([^()]+)\) \* \w+ \/ (vec2\([^()]+\)|[\d.]+)/g)].map((m) => ({
    matrix: numbers(m[1]!),
    period: numbers(m[2]!.replace(/^vec2\(|\)$/g, '')),
  }));
  const tiles = Object.values(WAVE_READS).map(({ turn, scale }) => ({ matrix: [...turn], period: [scale] }));
  return [...inline, ...tiles];
}

describe('sea patterns', () => {
  it('do not move when the origin is shifted by the pattern period', () => {
    const reads = turnedReads();
    expect(reads.length).toBeGreaterThanOrEqual(7);
    for (const { matrix, period } of reads) {
      const [a, b, c, d] = matrix as [number, number, number, number];
      const [u, v = u] = period as [number, number?];
      for (const [x, y] of [[a, b], [c, d]] as const) {
        expect((x * PATTERN_PERIOD) / u!).toSatisfy(Number.isInteger);
        expect((y * PATTERN_PERIOD) / v!).toSatisfy(Number.isInteger);
      }
    }
  });

  it('keep the foam of the realistic sea in place too', () => {
    const periods = [...realistic.matchAll(/ \/ vec2\(([\d.]+), ([\d.]+)\)/g)].flatMap((m) => [Number(m[1]), Number(m[2])]);
    expect(periods.length).toBeGreaterThanOrEqual(6);
    for (const period of periods) expect(PATTERN_PERIOD % period).toBe(0);
  });
});
