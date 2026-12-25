import { describe, expect, it, vi } from 'vitest';
import { createSettings, SETTINGS } from './settings';

const DEFAULT_SETTINGS = Object.fromEntries(SETTINGS.map((d) => [d.key, d.initial]));

function memory(initial?: string) {
  let value = initial ?? null;
  const storage = { getItem: () => value, setItem: (_: string, next: string) => void (value = next) };
  return { get: () => storage, saved: () => JSON.parse(value!) };
}

describe('createSettings', () => {
  it('starts from the defaults and remembers changes', () => {
    const store = memory();
    const settings = createSettings(store.get);
    expect(settings.values).toEqual(DEFAULT_SETTINGS);
    settings.set('music', 0.25);
    settings.set('muted', true);
    expect(createSettings(store.get).values).toEqual({ ...DEFAULT_SETTINGS, music: 0.25, muted: true });
  });

  it.each([
    ['not JSON', '{'],
    ['not an object', '3'],
    ['null', 'null'],
  ])('uses the defaults when the saved value is %s', (_, saved) => {
    expect(createSettings(memory(saved).get).values).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps each value only if it has the right type and is in range', () => {
    const saved = JSON.stringify({ master: 7, music: -1, ambience: '1', voices: 0, muted: 'yes', invertY: true });
    expect(createSettings(memory(saved).get).values).toEqual({ ...DEFAULT_SETTINGS, voices: 0, invertY: true });
  });

  it('clamps what is set and refuses what is not a number', () => {
    const settings = createSettings(memory().get);
    settings.set('mouseSensitivity', 100);
    expect(settings.values.mouseSensitivity).toBe(3);
    settings.set('master', Number.NaN);
    expect(settings.values.master).toBe(DEFAULT_SETTINGS.master);
  });

  it('tells subscribers the current values and every change', () => {
    const settings = createSettings(memory().get);
    const listener = vi.fn();
    settings.subscribe(listener);
    settings.set('music', 0.5);
    expect(listener.mock.calls.map(([values]) => values.music)).toEqual([DEFAULT_SETTINGS.music, 0.5]);
  });

  it('accepts only the listed options of a choice', () => {
    const definitions = [
      {
        key: 'quality',
        label: 'settings',
        group: 'settings',
        type: 'choice',
        initial: 'high',
        options: [
          { value: 'high', label: 'settings' },
          { value: 'low', label: 'settings' },
        ],
      },
    ] as const;
    const settings = createSettings(memory('{"quality":"ultra"}').get, definitions);
    expect(settings.values.quality).toBe('high');
    settings.set('quality', 'low');
    settings.set('quality', 'ultra');
    expect(settings.values.quality).toBe('low');
  });

  it('still works when storage is unavailable', () => {
    const settings = createSettings(() => {
      throw new Error('denied');
    });
    settings.set('muted', true);
    expect(settings.values.muted).toBe(true);
  });
});
