import { describe, expect, it } from 'vitest';
import { loadStyle, saveStyle, styleOfKey } from './styleChoice';

const memory = () => {
  const items = new Map<string, string>();
  const storage = { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v) };
  return () => storage;
};
const broken = () => {
  throw new Error('denied');
};

describe('loadStyle', () => {
  it('starts with the picture book', () => {
    expect(loadStyle(memory(), null)).toBe('pictureBook');
  });

  it('restores the saved style', () => {
    const storage = memory();
    saveStyle(storage, 'watercolor');
    expect(loadStyle(storage, null)).toBe('watercolor');
  });

  it('prefers the number in the URL to the saved style', () => {
    const storage = memory();
    saveStyle(storage, 'watercolor');
    expect(loadStyle(storage, '3')).toBe('realistic');
    expect(loadStyle(storage, '0')).toBe('pictureBook');
  });

  it('ignores values that are not styles', () => {
    const storage = memory();
    storage().setItem('whales.style', 'oil');
    for (const query of ['', '9', 'x', null]) expect(loadStyle(storage, query)).toBe('pictureBook');
  });

  it('works without storage', () => {
    expect(loadStyle(broken, null)).toBe('pictureBook');
    expect(() => saveStyle(broken, 'lowPoly')).not.toThrow();
  });
});

describe('styleOfKey', () => {
  it('maps the number keys 1 to 4 to the styles', () => {
    expect(['Digit1', 'Digit2', 'Numpad3', 'Digit4'].map(styleOfKey)).toEqual([
      'pictureBook',
      'lowPoly',
      'watercolor',
      'realistic',
    ]);
    expect(['Digit0', 'Digit5', 'KeyA'].map(styleOfKey)).toEqual([null, null, null]);
  });
});
