import { describe, expect, it } from 'vitest';
import { createClock } from '../sim/time';
import { createSettings } from './settings';
import { bindTimeSpeed } from './timeSpeed';

const storage = (saved: object = {}) => {
  let value = JSON.stringify(saved);
  return () => ({ getItem: () => value, setItem: (_: string, next: string) => void (value = next) });
};

describe('bindTimeSpeed', () => {
  it('runs the clock at the saved speed and follows later choices', () => {
    const clock = createClock();
    const settings = createSettings(storage({ timeSpeed: '0' }));
    bindTimeSpeed(settings, clock, null);
    expect(clock.speed).toBe(0);
    settings.set('timeSpeed', '5');
    expect(clock.speed).toBe(5);
  });

  it('leaves a speed given in the URL until the player chooses one', () => {
    const clock = createClock();
    clock.speed = 100;
    const settings = createSettings(storage({ timeSpeed: '5' }));
    bindTimeSpeed(settings, clock, 100);
    expect(clock.speed).toBe(100);
    settings.set('timeSpeed', '1');
    expect(clock.speed).toBe(1);
  });

  it('does not undo a speed set elsewhere when another setting changes', () => {
    const clock = createClock();
    const settings = createSettings(storage());
    bindTimeSpeed(settings, clock, null);
    clock.speed = 0;
    settings.set('master', 0.5);
    expect(clock.speed).toBe(0);
  });
});
