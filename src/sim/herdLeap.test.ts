import { describe, expect, it } from 'vitest';
import { individualOf } from '../whale/individual';
import type { Npc } from './herd';
import { leapDue, stepLeap } from './herdLeap';

const npcAt = (y: number): Npc => ({
  id: 3,
  individual: individualOf('humpback', 1),
  behavior: { kind: 'swim' },
  position: { x: 0, y, z: 0 },
  yaw: 0,
  pitch: 0,
  roll: 0,
  yawRate: 0,
  speed: 6,
  drift: { x: 0, y: 0, z: 0 },
  climb: 0,
  slot: { x: 0, y: 0, z: 0 },
  swimPhase: 0,
  swimStrength: 1,
  opacity: 1,
  nextSpout: 0,
  lastSpout: 0,
  answering: false,
});

/** 1 頭に順番が回るまでの秒数を数える */
function chances(npc: Npc, bed: number, seconds: number) {
  let count = 0;
  const player = { x: 100, y: 60, z: 0 };
  for (let time = 0; time < seconds; time += 0.05) {
    if (leapDue(npc, time + 0.05, 0.05, player, () => bed)) count++;
  }
  return count;
}

describe('leapDue', () => {
  it('gives a whale low over the sea a turn every few minutes', () => {
    expect(chances(npcAt(80), -60, 600)).toBeGreaterThanOrEqual(2);
    expect(chances(npcAt(80), -60, 600)).toBeLessThanOrEqual(4);
  });

  it('never sends a whale over land, shallows or high in the sky into the sea', () => {
    expect(chances(npcAt(80), 20, 600)).toBe(0);
    expect(chances(npcAt(80), -10, 600)).toBe(0);
    expect(chances(npcAt(600), -60, 600)).toBe(0);
  });
});

describe('stepLeap', () => {
  it('takes a whale into the sea, out of it in a leap and back to the sky', () => {
    const npc = npcAt(80);
    npc.behavior = { kind: 'leap', phase: 'dive', vy: 0, time: 0 };
    const heights: number[] = [];
    let jumped = false;
    for (let t = 0; t < 90 && npc.behavior.kind === 'leap'; t += 0.05) {
      jumped ||= npc.behavior.phase === 'air' && npc.position.y > 8;
      stepLeap(npc, 0.05);
      heights.push(npc.position.y);
    }
    expect(Math.min(...heights)).toBeLessThan(-10);
    expect(jumped).toBe(true);
    expect(npc.behavior.kind).toBe('swim');
    expect(npc.position.y).toBeGreaterThan(25);
  });
});
