import { describe, expect, it, vi } from 'vitest';
import { createSelector, loadChoice, pickOwn, saveChoice } from './choice';

function memory(initial: string | null = null) {
  let value = initial;
  return () => ({ getItem: () => value, setItem: (_: string, next: string) => void (value = next) });
}
const none = new URLSearchParams();

describe('loadChoice', () => {
  it('starts with the first humpback and restores what was saved', () => {
    const storage = memory();
    expect(loadChoice(storage, none)).toEqual({ species: 'humpback', seed: 1 });
    saveChoice(storage, { species: 'orca', seed: 7 });
    expect(loadChoice(storage, none)).toEqual({ species: 'orca', seed: 7 });
  });

  it('does not take an empty seed in the query as seed 0', () => {
    const storage = memory(JSON.stringify({ species: 'orca', seed: 7 }));
    expect(loadChoice(storage, new URLSearchParams('seed='))).toEqual({ species: 'orca', seed: 7 });
  });

  it('lets the query override the saved values one by one', () => {
    const storage = memory(JSON.stringify({ species: 'orca', seed: 7 }));
    expect(loadChoice(storage, new URLSearchParams('species=blue'))).toEqual({ species: 'blue', seed: 7 });
    expect(loadChoice(storage, new URLSearchParams('seed=3'))).toEqual({ species: 'orca', seed: 3 });
  });

  it.each([
    'oops',
    'null',
    JSON.stringify({ species: 'shark', seed: -1 }),
    JSON.stringify({ species: 3, seed: 1.5 }),
    JSON.stringify({ seed: 1e12 }),
  ])('ignores the broken value %s', (saved) => {
    expect(loadChoice(memory(saved), new URLSearchParams('species=x&seed=abc'))).toEqual({
      species: 'humpback',
      seed: 1,
    });
  });
});

describe('createSelector', () => {
  const deferred = () => {
    let resolve!: () => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<void>((a, b) => ((resolve = a), (reject = b)));
    return { promise, resolve, reject };
  };
  const setup = () => {
    const loads = new Map<string, ReturnType<typeof deferred>>();
    const shown = vi.fn();
    const state = vi.fn();
    const selector = createSelector<string>({
      load(value) {
        const load = deferred();
        loads.set(value, load);
        return load.promise;
      },
      shown,
      state,
    });
    return { selector, loads, shown, state };
  };
  const settle = () => new Promise((done) => setTimeout(done));

  it('shows the last choice even when an earlier one finishes later', async () => {
    const { selector, loads, shown, state } = setup();
    selector.choose('blue');
    selector.choose('orca');
    expect(state).toHaveBeenLastCalledWith('loading');
    loads.get('orca')!.resolve();
    await settle();
    loads.get('blue')!.resolve();
    await settle();
    expect(shown.mock.calls).toEqual([['orca']]);
    expect(state).toHaveBeenLastCalledWith('ready');
  });

  it('reports a failure of the last choice only', async () => {
    const { selector, loads, shown, state } = setup();
    selector.choose('blue');
    selector.choose('orca');
    loads.get('blue')!.reject(new Error('no'));
    await settle();
    expect(state).toHaveBeenLastCalledWith('loading');
    loads.get('orca')!.reject(new Error('no'));
    await settle();
    expect(state).toHaveBeenLastCalledWith('failed');
    expect(shown).not.toHaveBeenCalled();
  });
});

describe('pickOwn', () => {
  const shown = { species: 'orca', seed: 7 } as const;

  it('keeps the own individual when only the species of a borrowed whale is changed', () => {
    expect(pickOwn({ species: 'blue', seed: 7 }, shown, 3)).toEqual({ species: 'blue', seed: 3 });
  });

  it('takes the individual which the player asked for', () => {
    expect(pickOwn({ species: 'orca', seed: 8 }, shown, 3)).toEqual({ species: 'orca', seed: 8 });
  });

  it('chooses nothing when the borrowed whale itself is picked again', () => {
    expect(pickOwn(shown, shown, 3)).toBeNull();
  });

  it('takes everything as asked for a whale of the player', () => {
    expect(pickOwn({ species: 'blue', seed: 7 }, shown, null)).toEqual({ species: 'blue', seed: 7 });
  });
});
