import { describe, expect, it } from 'vitest';
import { loadLanguage, saveLanguage } from './language';

const memory = (initial: Record<string, string> = {}) => {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
};
const denied = () => {
  throw new Error('SecurityError');
};

describe('language', () => {
  it.each([
    ['ja', 'ja'],
    ['ja-JP', 'ja'],
    ['en-US', 'en'],
    ['fr', 'en'],
  ])('defaults from navigator.language %s to %s', (navigatorLanguage, expected) => {
    const storage = memory();
    expect(loadLanguage(() => storage, navigatorLanguage)).toBe(expected);
  });

  it('prefers the saved choice', () => {
    const storage = memory();
    saveLanguage(() => storage, 'en');
    expect(loadLanguage(() => storage, 'ja-JP')).toBe('en');
  });

  it('ignores an unknown saved value', () => {
    const storage = memory({ 'whales.language': 'xx' });
    expect(loadLanguage(() => storage, 'ja')).toBe('ja');
  });

  it('works when accessing storage throws', () => {
    expect(loadLanguage(denied, 'ja')).toBe('ja');
    expect(() => saveLanguage(denied, 'en')).not.toThrow();
  });

  it('works when reading and writing throw', () => {
    const broken = () => ({ getItem: denied, setItem: denied });
    expect(loadLanguage(broken, 'en')).toBe('en');
    expect(() => saveLanguage(broken, 'ja')).not.toThrow();
  });
});
