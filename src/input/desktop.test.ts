import { describe, expect, it } from 'vitest';
import { NO_CONTROLS } from '../sim/flight';
import { KeyState } from './desktop';

const held = (...codes: string[]) => {
  const keys = new KeyState();
  for (const code of codes) keys.press(code);
  return keys;
};

describe('KeyState', () => {
  it('maps physical key codes to the values the whale understands', () => {
    expect(held('KeyW', 'KeyD', 'Space').controls()).toEqual({ turn: 1, climb: 1, throttle: 1 });
    expect(held('KeyS', 'KeyA', 'ShiftRight').controls()).toEqual({ turn: -1, climb: -1, throttle: -1 });
  });

  it('cancels opposite keys', () => {
    expect(held('KeyW', 'KeyS', 'KeyA', 'KeyD', 'Space', 'ShiftLeft').controls()).toEqual(NO_CONTROLS);
  });

  it('keeps a control held while either Shift is down', () => {
    const keys = held('ShiftLeft', 'ShiftRight');
    keys.release('ShiftLeft');
    expect(keys.controls().climb).toBe(-1);
  });

  it('forgets every held key on clear', () => {
    const keys = held('KeyW', 'KeyA', 'Space');
    keys.clear();
    expect(keys.controls()).toEqual(NO_CONTROLS);
  });
});
