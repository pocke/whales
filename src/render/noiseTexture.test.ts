import { afterEach, describe, expect, it, vi } from 'vitest';
import { cloudBaker } from './cloudBaker';
import { noiseReady, noiseTexture } from './noiseTexture';

vi.mock('./cloudBaker', () => ({ cloudBaker: { bake: vi.fn() } }));

describe('the noise texture', () => {
  afterEach(() => vi.useRealTimers());

  it('asks for the noise again when it could not be made', () => {
    vi.useFakeTimers();
    const bake = vi.mocked(cloudBaker.bake);
    noiseTexture();
    bake.mock.calls[0]![2]!();
    vi.advanceTimersByTime(30_000);
    expect(bake).toHaveBeenCalledTimes(2);
    bake.mock.calls[1]![1]([new Uint8Array(4)]);
    expect(noiseReady()).toBe(true);
  });
});
