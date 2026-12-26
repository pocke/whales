import { describe, expect, it } from 'vitest';
import { paperData, paperRepeat } from './paper';

const SIZE = 128;
const data = paperData(SIZE);
const at = (x: number, y: number, channel: number) => data[(y * SIZE + x) * 2 + channel]!;

/** x の列と右隣の列の、テクセルの差の平均 */
const step = (channel: number, x: number) => {
  let sum = 0;
  for (let y = 0; y < SIZE; y++) sum += Math.abs(at((x + 1) % SIZE, y, channel) - at(x, y, channel));
  return sum / SIZE;
};
const rowStep = (channel: number, y: number) => {
  let sum = 0;
  for (let x = 0; x < SIZE; x++) sum += Math.abs(at(x, (y + 1) % SIZE, channel) - at(x, y, channel));
  return sum / SIZE;
};

describe('paperData', () => {
  it.each([0, 1])('チャンネル %i は端を超えて繰り返しても継ぎ目が出ない', (channel) => {
    const inner = Array.from({ length: SIZE - 1 }, (_, i) => step(channel, i));
    const rows = Array.from({ length: SIZE - 1 }, (_, i) => rowStep(channel, i));
    expect(step(channel, SIZE - 1)).toBeLessThan(Math.max(...inner) * 1.1);
    expect(rowStep(channel, SIZE - 1)).toBeLessThan(Math.max(...rows) * 1.1);
  });

  it.each([0, 1])('チャンネル %i は明暗の幅いっぱいを使い、平均は中ほど', (channel) => {
    const values = Array.from({ length: SIZE * SIZE }, (_, i) => data[i * 2 + channel]!);
    expect(Math.min(...values)).toBeLessThan(10);
    expect(Math.max(...values)).toBeGreaterThan(245);
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    expect(mean).toBeGreaterThan(100);
    expect(mean).toBeLessThan(155);
  });
});

describe('paperData の高さ', () => {
  it('くぼみは数テクセルにわたり、1 テクセルごとのざらつきにならない', () => {
    const inner = Array.from({ length: SIZE - 1 }, (_, i) => step(0, i));
    expect(inner.reduce((a, b) => a + b, 0) / inner.length).toBeLessThan(45);
  });
});

describe('paperRepeat', () => {
  it('紙目の大きさは画素数によらず、画面の短い辺の割合で決まる', () => {
    const small = paperRepeat(1280, 720);
    const large = paperRepeat(2560, 1440);
    expect(large).toEqual(small);
  });

  it('紙目は縦横に引き伸ばさない', () => {
    const { x, y } = paperRepeat(390, 844);
    expect(390 / x).toBeCloseTo(844 / y);
  });
});
