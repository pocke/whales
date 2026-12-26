import { describe, expect, it } from 'vitest';
import { createSleep, type Sleep } from '../sim/sleep';
import { individualOf } from '../whale/individual';
import { createRestingWhales } from './restingWhales';
import { createInstance, type WhaleInstance } from './whale';

const whaleAt = (seed: number, x: number, z: number): WhaleInstance => ({
  ...createInstance(individualOf('orca', seed)),
  position: { x, y: 0, z },
});

/** 眠っている間の 1 フレーム分。company は仲間の定位置の番号 */
function frame(others: WhaleInstance[], slots: number[]) {
  const sleep: Sleep = createSleep();
  Object.assign(sleep, { phase: 'sleeping', settled: 1, company: new Map(slots.map((slot, i) => [others[i]!.individual, { slot, rest: 1 }])) });
  const own = whaleAt(1, 0, 0);
  const list = [own, ...others];
  createRestingWhales(sleep)(list, own);
  return list;
}

describe('the company of a sleeping whale', () => {
  it('draws only the whales of the simulation', () => {
    expect(frame([whaleAt(2, 10, 10)], [2])).toHaveLength(2);
    expect(frame([], [])).toHaveLength(1);
  });

  it('closes the eyes of the company, and leaves them where the simulation put them', () => {
    const [, member, stranger] = frame([whaleAt(2, 40, 7), whaleAt(3, 300, 0)], [1]);
    expect(member!.extra![2]).toBe(1);
    expect(member!.position.x).toBe(40);
    expect(member!.position.z).toBe(7);
    expect(stranger!.extra?.[2] ?? 0).toBe(0);
  });
});
