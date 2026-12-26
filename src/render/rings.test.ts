import { describe, expect, it } from 'vitest';
import type { Ring, RingKind } from '../sim/chorus';
import { ringsWithoutPlayer } from './rings';

describe('ringsWithoutPlayer', () => {
  it('drops the rings spreading from the player, who is hidden', () => {
    const kinds: RingKind[] = ['call', 'reply', 'toward', 'distant'];
    const rings = kinds.map((kind) => ({ kind }) as Ring);
    expect(ringsWithoutPlayer(rings).map((ring) => ring.kind)).toEqual(['reply', 'distant']);
  });
});
