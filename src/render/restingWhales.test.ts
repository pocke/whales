import { describe, expect, it } from 'vitest';
import { createSleep, type Sleep } from '../sim/sleep';
import { individualOf } from '../whale/individual';
import { createRestingWhales } from './restingWhales';
import { createInstance, type WhaleInstance } from './whale';

const orcas = [2, 3].map((seed) => individualOf('orca', seed));
const whaleAt = (seed: 2 | 3, x: number, z: number, yaw = 0): WhaleInstance => ({
  ...createInstance(orcas[seed - 2]!),
  position: { x, y: 0, z },
  yaw,
});

/** 眠り始めてからの 1 フレーム分。仲間の元の位置と向きは others が決める */
function scene() {
  const sleep: Sleep = createSleep();
  const rest = createRestingWhales(sleep);
  const player = individualOf('orca', 1);
  return (others: WhaleInstance[], settled: number) => {
    Object.assign(sleep, { phase: 'sleeping', settled, time: settled });
    const own = { ...createInstance(player), position: { x: 0, y: 0, z: 0 } };
    const list = [own, ...others];
    rest(list, own);
    return list;
  };
}

const seeds = (list: WhaleInstance[]) => list.map((w) => w.individual);

describe('the company of a sleeping whale', () => {
  const near = whaleAt(2, 10, 10);
  const far = () => whaleAt(3, 300, 0);

  it('is chosen when it falls asleep, and does not change with the distance', () => {
    const frame = scene();
    const newcomer = far();
    const first = frame([{ ...near }, newcomer], 1);
    const later = frame([whaleAt(2, 500, 500), whaleAt(3, 5, 5)], 1);
    expect(first).toHaveLength(5);
    expect(later).toHaveLength(5);
    for (const axis of ['x', 'z'] as const) {
      expect(later[1]!.position[axis]).toBeCloseTo(first[1]!.position[axis], 6);
    }
    expect(later[2]!.position).toEqual({ x: 5, y: 0, z: 5 });
    expect(seeds(later).slice(3)).toEqual(seeds(first).slice(3));
  });

  it('turns one way only, even when the whale it follows crosses straight back', () => {
    const frame = scene();
    const yaws = [Math.PI - 0.02, Math.PI + 0.02, Math.PI - 0.02].map(
      (yaw) => frame([whaleAt(2, 10, 10, yaw)], 0.5)[1]!.yaw,
    );
    expect(Math.abs(yaws[1]! - yaws[0]!)).toBeLessThan(0.1);
    expect(Math.abs(yaws[2]! - yaws[1]!)).toBeLessThan(0.1);
  });

  it('leaves the tails to the simulation', () => {
    const frame = scene();
    const phase = near.swimPhase;
    expect(frame([{ ...near }], 1)[1]!.swimPhase).toBe(phase);
  });
});
