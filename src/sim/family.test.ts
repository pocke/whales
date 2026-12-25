import { describe, expect, it } from 'vitest';
import { CALF_AGE } from '../whale/individual';
import { createHerd, createSurroundings, MAX_CALVES, MAX_WHALES, minimumGap, stepHerd, type Herd, type Npc } from './herd';

const DT = 1 / 20;
const distance = (a: Npc, b: Npc) =>
  Math.hypot(a.position.x - b.position.x, a.position.y - b.position.y, a.position.z - b.position.z);
const calves = (herd: Herd) =>
  herd.pods.flatMap((pod) => pod.whales.filter((w) => w.behavior.kind === 'calf').map((calf) => ({ pod, calf })));

/** 群れを多く作って、子がいるものを集める */
function watch(seeds: number[], seconds: number, each: (herd: Herd, time: number) => void) {
  for (const seed of seeds) {
    const herd = createHerd(seed);
    const around = createSurroundings(14);
    for (let i = 0; i < seconds / DT; i++) {
      around.player.x += around.player.speed * DT;
      around.view.x = around.player.x - 30;
      stepHerd(herd, around, DT, () => 0);
      each(herd, i * DT);
    }
  }
}

describe('calves', () => {
  it('come with a mother in pods of every species, within the limit of whales', { timeout: 60_000 }, () => {
    const species = new Set<string>();
    let most = 0;
    let mostCalves = 0;
    watch([1, 2, 3, 4, 5, 6, 7, 8], 200, (herd) => {
      most = Math.max(most, herd.pods.reduce((sum, pod) => sum + pod.whales.filter((w) => w.behavior.kind === 'swim').length, 0));
      mostCalves = Math.max(mostCalves, [...calves(herd)].length);
      for (const { pod, calf } of calves(herd)) {
        if (calf.behavior.kind !== 'calf') continue;
        const { mother } = calf.behavior;
        expect(pod.whales).toContain(mother);
        expect(calf.individual.age).toBe(CALF_AGE);
        expect(calf.individual.length).toBeLessThan(mother.individual.length / 2);
        if (mother.individual.species === 'orca') expect(mother.individual.variant).toBe('female');
        species.add(pod.species);
      }
    });
    expect(species.size).toBe(5);
    expect(most).toBeLessThanOrEqual(MAX_WHALES);
    expect(mostCalves).toBeLessThanOrEqual(MAX_CALVES);
  });

  it('stay by their mothers, sometimes going off to play and coming back', { timeout: 60_000 }, () => {
    const near = new Map<number, number>();
    const far = new Map<number, number>();
    const last = new Map<number, number>();
    const returned = new Set<number>();
    let longestAway = 0;
    let closest = Infinity;
    watch([1, 2, 3, 4, 5, 6], 300, (herd, time) => {
      for (const { calf } of calves(herd)) {
        if (calf.behavior.kind !== 'calf') continue;
        const { mother } = calf.behavior;
        const gap = minimumGap(calf.individual.length, mother.individual.length);
        const d = distance(calf, mother) / gap;
        closest = Math.min(closest, d);
        if (d < 1.8) {
          near.set(calf.id, (near.get(calf.id) ?? 0) + DT);
          if (far.has(calf.id)) returned.add(calf.id);
          last.set(calf.id, time);
        } else {
          if (d > 2.2) far.set(calf.id, (far.get(calf.id) ?? 0) + DT);
          longestAway = Math.max(longestAway, time - (last.get(calf.id) ?? time));
        }
      }
    });
    const together = [...near.values()].reduce((a, b) => a + b, 0);
    const apart = [...far.values()].reduce((a, b) => a + b, 0);
    expect(together).toBeGreaterThan(apart * 3);
    expect(returned.size).toBeGreaterThan(3);
    expect(longestAway).toBeLessThan(40);
    expect(closest).toBeGreaterThan(0.95);
  });
});
