import { describe, expect, it } from 'vitest';
import { NO_CONTROLS } from '../sim/flight';
import { KeyState } from './keys';

describe('KeyState', () => {
  it('maps physical key codes to controls', () => {
    const keys = new KeyState();
    for (const code of ['KeyW', 'KeyD', 'Space', 'ShiftRight']) keys.press(code);
    expect(keys.controls()).toEqual({ ...NO_CONTROLS, accelerate: true, right: true, up: true, down: true });
    keys.release('KeyW');
    expect(keys.controls().accelerate).toBe(false);
  });

  it('keeps a control held while either Shift is down', () => {
    const keys = new KeyState();
    keys.press('ShiftLeft');
    keys.press('ShiftRight');
    keys.release('ShiftLeft');
    expect(keys.controls().down).toBe(true);
  });

  it('forgets every held key on clear', () => {
    const keys = new KeyState();
    for (const code of ['KeyW', 'KeyA', 'KeyS', 'Space']) keys.press(code);
    keys.clear();
    expect(keys.controls()).toEqual(NO_CONTROLS);
  });
});
