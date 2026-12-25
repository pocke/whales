import { describe, expect, it } from 'vitest';
import { admit } from './voices';

describe('admit', () => {
  it('accepts while below the limit', () => {
    expect(admit([0.5], 0.1, 2)).toEqual({ accept: true });
  });

  it('replaces the quietest voice with a louder one when full', () => {
    expect(admit([0.5, 0.2, 0.9], 0.4, 3)).toEqual({ accept: true, evict: 1 });
  });

  it('rejects a voice which is not louder than any when full', () => {
    expect(admit([0.5, 0.2], 0.2, 2)).toEqual({ accept: false });
  });
});
