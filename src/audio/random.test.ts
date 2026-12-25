import { describe, expect, it } from 'vitest';
import { seeded } from './random';

describe('seeded', () => {
  it('repeats the same sequence for the same seeds and differs otherwise', () => {
    const take = (next: () => number) => Array.from({ length: 4 }, next);
    expect(take(seeded(1, 2))).toEqual(take(seeded(1, 2)));
    expect(take(seeded(1, 2))).not.toEqual(take(seeded(2, 1)));
  });
});
