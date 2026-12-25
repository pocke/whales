import { describe, expect, it } from 'vitest';
import { loadWorld, pickWorld, saveWorld } from './worldSeed';

const store = (saved: string | null = null) => {
  let value = saved;
  return () => ({ getItem: () => value, setItem: (_: string, next: string) => void (value = next) }) as unknown as Storage;
};
const load = (saved: string | null, search = '', shared: number | null = null) =>
  loadWorld(store(saved), new URLSearchParams(search), shared);

describe('loadWorld', () => {
  it('starts in the first world unless another was chosen', () => {
    expect(load(null)).toBe(1);
    const storage = store();
    saveWorld(storage, 42);
    expect(loadWorld(storage, new URLSearchParams(), null)).toBe(42);
  });

  it('prefers the shared world, then the address, to the saved one', () => {
    expect(load('42', 'world=7', 9)).toBe(9);
    expect(load('42', 'world=7')).toBe(7);
  });

  it.each(['abc', '-1', '1.5', '1000000', ''])('ignores a broken saved value %j', (saved) => {
    expect(load(saved)).toBe(1);
  });

  it.each(['abc', '-3', '2.5', '1234567'])('ignores ?world=%s, which a link could not carry', (world) => {
    expect(load('42', `world=${world}`)).toBe(42);
  });

  it('tells whether the world could be saved', () => {
    expect(saveWorld(store(), 3)).toBe(true);
  });

  it('starts even when the storage is not available', () => {
    const broken = () => {
      throw new Error('denied');
    };
    expect(loadWorld(broken, new URLSearchParams(), null)).toBe(1);
    expect(saveWorld(broken, 3)).toBe(false);
  });
});

describe('pickWorld', () => {
  it('always moves to a world other than the present one', () => {
    expect(pickWorld(0, () => 0)).not.toBe(0);
    expect(pickWorld(999_999, () => 0.9999999)).not.toBe(999_999);
  });
});
