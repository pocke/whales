import { describe, expect, it } from 'vitest';
import { PATTERN_PERIOD } from '../sim/terrainWaves';
import source from './realisticLand.ts?raw';

describe('realistic land patterns', () => {
  it('do not move when the origin is shifted by the pattern period', () => {
    // p や u を割る数。vec2(1. / a, 1. / b) は a が水平の周期
    const periods = [
      ...source.matchAll(/(?:\bp|\bh \* 3\. \+ u \/ 8\.\)|h \* 2\.\)) \/ (\d+)\./g),
      ...source.matchAll(/vec2\(1\. \/ (\d+)\./g),
    ].map((m) => Number(m[1]));
    expect(periods.length).toBeGreaterThanOrEqual(8);
    // h と一緒に割る p の傾き (/ 8) も含めて割り切れる必要がある
    for (const period of periods) expect(PATTERN_PERIOD % (period * 8)).toBe(0);
  });
});
