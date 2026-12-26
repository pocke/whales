import { describe, expect, it } from 'vitest';
import { createStore } from './terrainStore';
import { chunkKey, type ChunkId } from './terrainLod';

const id = (ix: number): ChunkId => ({ level: 0, ix, iz: 0 });
const range = { minHeight: -1, maxHeight: 1 };

describe('terrain store', () => {
  it('requests each missing chunk once, in order, within the in-flight limit', () => {
    const store = createStore(8);
    expect(store.update([id(0), id(1), id(2)], 2)).toEqual([id(0), id(1)]);
    expect(store.update([id(0), id(1), id(2)], 2)).toEqual([]);
    store.receive(id(0), range);
    expect(store.update([id(0), id(1), id(2)], 2)).toEqual([id(2)]);
  });

  it('requests the next chunks of the same list after one arrives', () => {
    const store = createStore(8);
    store.update([id(0), id(1), id(2), id(3)], 2);
    store.receive(id(0), range);
    expect(store.next(2)).toEqual([id(2)]);
    store.receive(id(2), range);
    store.receive(id(1), range);
    expect(store.next(2)).toEqual([id(3)]);
    expect(store.next(2)).toEqual([]);
  });

  it('asks again for a chunk without a slot only when the list is chosen again', () => {
    const store = createStore(1);
    store.update([id(0), id(1)], 2);
    store.receive(id(0), range);
    expect(store.receive(id(1), range)).toBeNull();
    expect(store.next(2)).toEqual([]);
    expect(store.update([id(0), id(1)], 2)).toEqual([id(1)]);
  });

  it('discards a result which is no longer wanted', () => {
    const store = createStore(8);
    store.update([id(0)], 4);
    store.update([id(5)], 4);
    expect(store.receive(id(0), range)).toBeNull();
    expect(store.get(chunkKey(id(0)))).toBeUndefined();
    expect(store.receive(id(5), range)).not.toBeNull();
  });

  it('reuses the slot of the chunk unused for the longest time', () => {
    const store = createStore(2);
    const load = (ix: number) => {
      store.update([id(ix)], 4);
      return store.receive(id(ix), range);
    };
    const first = load(0);
    const second = load(1);
    expect(second).not.toBe(first);
    expect(load(2)).toBe(first);
    expect(store.get(chunkKey(id(0)))).toBeUndefined();
    expect(store.get(chunkKey(id(1)))).toBeDefined();
  });

  it('never evicts a chunk which is wanted now', () => {
    const store = createStore(2);
    store.update([id(0), id(1), id(2)], 4);
    store.receive(id(0), range);
    store.receive(id(1), range);
    expect(store.receive(id(2), range)).toBeNull();
    expect(store.get(chunkKey(id(0)))).toBeDefined();
  });
});
