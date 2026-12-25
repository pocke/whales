import { describe, expect, it } from 'vitest';
import { INITIAL_SCREEN, nextScreen, type Screen, type ScreenEvent } from './screen';

const after = (...events: ScreenEvent[]) => events.reduce<Screen>(nextScreen, INITIAL_SCREEN);

describe('screen', () => {
  it('starts playing once the pointer is locked', () => {
    expect(after().name).toBe('title');
    expect(after('locked').name).toBe('playing');
  });

  it('pauses in the menu when the lock is lost', () => {
    expect(after('locked', 'unlocked').name).toBe('menu');
  });

  it('opens the menu with a notice when the lock is refused, and can retry', () => {
    expect(after('lockFailed')).toEqual({ name: 'menu', lockFailed: true });
    expect(after('lockFailed', 'locked')).toEqual({ name: 'playing', lockFailed: false });
  });

  it('goes back to the title from the menu', () => {
    expect(after('locked', 'unlocked', 'toTitle').name).toBe('title');
    expect(after('locked', 'unlocked', 'toTitle', 'unlocked').name).toBe('title');
  });
});
