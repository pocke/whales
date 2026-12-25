import { describe, expect, it, vi } from 'vitest';
import type { Sound } from '../sim/chorus';
import { createRelay } from './relay';

const handle = () => ({ duration: 2, setPosition: vi.fn(), stop: vi.fn() });

describe('relaying the voices', () => {
  it('plays each sound once and empties the list', () => {
    const playCall = vi.fn(() => handle());
    const sounds: Sound[] = [{ species: 'orca', kind: 'reply', seed: 3, position: { x: 1, y: 2, z: 3 } }];
    createRelay({ playCall })(sounds, 0.1);
    expect(playCall).toHaveBeenCalledWith('orca', 'reply', { position: { x: 1, y: 2, z: 3 }, seed: 3, variation: undefined });
    expect(sounds).toEqual([]);
  });

  it('moves a voice with the whale until it ends', () => {
    const playing = handle();
    const relay = createRelay({ playCall: () => playing });
    const follow = { x: 0, y: 0, z: 0 };
    relay([{ species: 'orca', kind: 'call', seed: 1, position: { ...follow }, follow }], 0.1);
    follow.x = 40;
    relay([], 1);
    expect(playing.setPosition).toHaveBeenLastCalledWith(follow);
    relay([], 1.5);
    relay([], 0.1);
    expect(playing.setPosition).toHaveBeenCalledTimes(1);
  });
});
