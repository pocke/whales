import { describe, expect, it } from 'vitest';
import { anchorOf, CALF_AGE, calfOf, individualOf } from './individual';
import { SPECIES, SPECIES_IDS, type SpeciesId } from './species';

const many = (id: SpeciesId) => Array.from({ length: 400 }, (_, seed) => individualOf(id, seed));

const LENGTHS: Record<SpeciesId, [number, number]> = {
  blue: [23, 27],
  humpback: [12, 15.5],
  sperm: [11, 18],
  orca: [5.5, 9],
  narwhal: [3.6, 4.7],
};

describe('individualOf', () => {
  it('returns the same individual for the same seed', () => {
    for (const id of SPECIES_IDS) expect(individualOf(id, 12345)).toEqual(individualOf(id, 12345));
  });

  it('keeps every body length within the range of the species, and uses most of it', () => {
    for (const id of SPECIES_IDS) {
      const lengths = many(id).map((w) => w.length);
      const [low, high] = LENGTHS[id];
      expect(Math.min(...lengths)).toBeGreaterThanOrEqual(low);
      expect(Math.max(...lengths)).toBeLessThanOrEqual(high);
      expect(Math.max(...lengths) - Math.min(...lengths)).toBeGreaterThan((high - low) * 0.6);
    }
  });

  it('has males and females of orcas and narwhals, with larger male orcas', () => {
    for (const id of ['orca', 'narwhal'] as const) {
      expect(new Set(many(id).map((w) => w.variant))).toEqual(new Set(['male', 'female']));
    }
    const mean = (variant: string) => {
      const lengths = many('orca').filter((w) => w.variant === variant).map((w) => w.length);
      return lengths.reduce((a, b) => a + b) / lengths.length;
    };
    expect(mean('male') - mean('female')).toBeGreaterThan(1);
  });

  it('gives tusks to male narwhals only, growing with age', () => {
    const narwhals = many('narwhal');
    for (const w of narwhals) expect(w.tusk > 0).toBe(w.variant === 'male');
    const males = narwhals.filter((w) => w.variant === 'male').sort((a, b) => a.age - b.age);
    const mean = (list: typeof males) => list.reduce((s, w) => s + w.tusk, 0) / list.length;
    expect(mean(males.slice(-50))).toBeGreaterThan(mean(males.slice(0, 50)) + 0.2);
    expect(Math.max(...males.map((w) => w.tusk))).toBeLessThanOrEqual(1);
  });

  it('keeps the drawn length of a sperm whale after shrinking its head', () => {
    const { length } = SPECIES.sperm;
    for (const individual of many('sperm').slice(0, 40)) {
      const nose = anchorOf(individual, [length / 2, 0, 0]);
      const tail = anchorOf(individual, [-length / 2, 0, 0]);
      expect(nose[0] - tail[0]).toBeCloseTo(individual.length, 6);
    }
  });

  it('gives smaller sperm whales smaller heads', () => {
    const sperm = many('sperm').sort((a, b) => a.length - b.length);
    expect(sperm[0].headScale).toBeLessThan(sperm[sperm.length - 1].headScale);
  });
});

describe('calfOf', () => {
  const mothers = (id: SpeciesId) => Array.from({ length: 200 }, (_, seed) => calfOf(id, seed, 1000));

  it('is well under half the size of a mother of the same length, without tusk or scars', () => {
    for (const id of SPECIES_IDS) {
      for (const calf of mothers(id)) {
        expect(calf.length / 1000).toBeGreaterThan(0.3);
        expect(calf.length / 1000).toBeLessThan(0.5);
        expect(calf.tusk).toBe(0);
        expect(calf.strength).toBeLessThan(0.2);
        expect(calf.age).toBe(CALF_AGE);
      }
    }
  });

  it('has a smaller head than adults for baleen and sperm whales, and a larger one for orcas and narwhals', () => {
    for (const id of ['blue', 'humpback', 'sperm'] as const) expect(mothers(id)[0].headScale).toBeLessThan(1);
    for (const id of ['orca', 'narwhal'] as const) expect(mothers(id)[0].headScale).toBeGreaterThan(1);
  });

  it('keeps the stretched or shrunk head within the body length', () => {
    for (const id of SPECIES_IDS) {
      const [calf] = mothers(id);
      const variant = SPECIES[id].variants.find((v) => v.id === calf.variant)!;
      const tail = -variant.length / 2 * calf.scale;
      const nose = anchorOf(calf, [variant.length / 2, 0, 0])[0];
      expect(nose - tail).toBeCloseTo(calf.length, 6);
    }
  });
});
