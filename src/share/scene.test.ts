import { describe, expect, it } from 'vitest';
import { decodeScene, encodeScene, keptUrl, sharedUrl, type Scene, worldUrl } from './scene';

const scene: Scene = {
  world: 42,
  x: -12_345,
  y: -30,
  z: 6789,
  yaw: -Math.PI / 2,
  hour: 17.5,
  style: 'lowPoly',
  species: 'narwhal',
  seed: 999_999,
};

describe('encodeScene', () => {
  it('comes back from a short text', () => {
    const text = encodeScene(scene);
    expect(text.length).toBeLessThan(60);
    const decoded = decodeScene(text)!;
    expect(decoded).toEqual({ ...scene, yaw: expect.any(Number) });
    expect(Math.cos(decoded.yaw - scene.yaw)).toBeCloseTo(1, 3);
  });

  it('rounds the position and keeps the hour within a day', () => {
    const decoded = decodeScene(encodeScene({ ...scene, x: 1.6, hour: 23.9999 }))!;
    expect(decoded.x).toBe(2);
    expect(decoded.hour).toBe(0);
  });
});

describe('decodeScene', () => {
  const parts = encodeScene(scene).split('.');
  const replaced = (index: number, value: string) => parts.map((part, i) => (i === index ? value : part)).join('.');

  it.each([
    ['nothing', null],
    ['an empty text', ''],
    ['another version', replaced(0, '9')],
    ['a missing part', parts.slice(0, -1).join('.')],
    ['an extra part', `${parts.join('.')}.1`],
    ['a huge world', replaced(1, '1000000')],
    ['a far position', replaced(2, '100000000')],
    ['a height above the ceiling', replaced(3, '2201')],
    ['a word for a number', replaced(3, 'high')],
    ['an empty number', replaced(4, '')],
    ['an exponent', replaced(4, '1e3')],
    ['an hour past the day', replaced(6, '1440')],
    ['an unknown style', replaced(7, '4')],
    ['an unknown species', replaced(8, 'shark')],
    ['a negative individual', replaced(9, '-1')],
  ])('rejects %s', (_, text) => {
    expect(decodeScene(text)).toBeNull();
  });
});

describe('the addresses', () => {
  const here = 'https://example.com/whales/?debug&world=3&s=old&lang=en#x';

  it('shares only the scene', () => {
    const url = new URL(sharedUrl(here, scene));
    expect(url.pathname).toBe('/whales/');
    expect([...url.searchParams]).toEqual([['s', encodeScene(scene)]]);
    expect(url.hash).toBe('');
  });

  it('drops what would hold the world in place when moving to another', () => {
    expect(worldUrl(here)).toBe('https://example.com/whales/?debug=&lang=en');
  });

  it('drops the shared view but stays in its world', () => {
    expect(keptUrl('https://example.test/whales/?debug&s=1.5.0.0.0.0.0.0.orca.1#x', 5)).toBe(
      'https://example.test/whales/?debug=&world=5#x',
    );
  });
});
