import { describe, expect, it } from 'vitest';
import { PATTERN_PERIOD } from '../sim/terrainWaves';
import { WAVE_READS } from './realisticSea';
import { BUBBLE_BOX } from './underwater';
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

/** `#if STYLE ...` の分岐を解いて、その画風でコンパイルされる行を返す。STYLE 以外の条件は残す */
function compiledFor(style: number) {
  const stack: { active: boolean; done: boolean }[] = [];
  const out: string[] = [];
  for (const line of source.split('\n')) {
    const [, directive, condition = ''] = line.match(/^\s*#(if|elif|else|endif)\b\s*(.*)$/) ?? [];
    const holds = () => (/\bSTYLE\b/.test(condition) ? Boolean(new Function('STYLE', `return ${condition}`)(style)) : true);
    const top = stack.at(-1);
    if (directive === 'if') {
      const active = holds();
      stack.push({ active, done: active });
    } else if (directive === 'elif') {
      top!.active = !top!.done && holds();
      top!.done ||= top!.active;
    } else if (directive === 'else') top!.active = !top!.done;
    else if (directive === 'endif') stack.pop();
    else if (stack.every((branch) => branch.active)) out.push(line);
  }
  return out.join('\n');
}

describe('sea highlight', () => {
  it('is left to realisticSurface in the realistic style', () => {
    expect(compiledFor(2)).toContain('smoothstep(.997, .999, highlight)');
    expect(compiledFor(3)).not.toContain('highlight');
  });
});

describe('sea patterns', () => {
  it('do not move when the origin is shifted by the pattern period', () => {
    const reads = turnedReads();
    expect(reads.length).toBeGreaterThanOrEqual(6);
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

describe('bubbles of the realistic sea', () => {
  it('do not jump when the pattern offset wraps around', () => {
    expect(PATTERN_PERIOD % BUBBLE_BOX).toBe(0);
  });
});
