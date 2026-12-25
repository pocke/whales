import { describe, expect, it } from 'vitest';
import { INITIAL_SCREEN, isMuffled, nextScreen, type Screen, type ScreenEvent } from './screen';

const after = (...events: ScreenEvent[]) => events.reduce<Screen>(nextScreen, INITIAL_SCREEN);
const playing: ScreenEvent[] = ['request', 'granted'];

describe('screen', () => {
  it('waits on the title until the request is granted', () => {
    expect(after('request').name).toBe('title');
    expect(after(...playing).name).toBe('playing');
  });

  it('pauses in the menu', () => {
    expect(after(...playing, 'paused').name).toBe('menu');
  });

  it('opens the menu with a notice when refused, and can retry', () => {
    expect(after('request', 'refused')).toMatchObject({ name: 'menu', lockFailed: true });
    expect(after('request', 'refused', ...playing)).toMatchObject({ name: 'playing', lockFailed: false });
  });

  it('ignores a refusal that arrives while playing', () => {
    expect(after(...playing, 'refused').name).toBe('playing');
  });

  it('stays on the title when a request is cancelled by going back', () => {
    expect(after('request', 'refused', 'request', 'toTitle', 'granted').name).toBe('title');
    expect(after('request', 'toTitle', 'refused').name).toBe('title');
  });

  it('returns from the selection and the settings to where they were opened', () => {
    expect(after('openSelect').name).toBe('select');
    expect(after('openSelect', 'back').name).toBe('title');
    expect(after(...playing, 'paused', 'openSettings').name).toBe('settings');
    expect(after(...playing, 'paused', 'openSettings', 'back').name).toBe('menu');
  });

  it('goes back one step from the menu to swimming', () => {
    expect(after(...playing, 'paused', 'back').name).toBe('playing');
  });

  it('has nowhere to go back to from the title or while swimming', () => {
    expect(after('back').name).toBe('title');
    expect(after(...playing, 'back').name).toBe('playing');
  });

  it('opens neither screen while swimming, and forgets a pending request on leaving', () => {
    expect(after(...playing, 'openSelect').name).toBe('playing');
    expect(after('request', 'openSettings', 'granted').name).toBe('settings');
  });

  it('goes back to the title from the menu', () => {
    expect(after(...playing, 'paused', 'toTitle', 'paused').name).toBe('title');
  });

  it('muffles the sound in the menu and in the screens opened from it', () => {
    expect(isMuffled(after(...playing, 'paused'))).toBe(true);
    expect(isMuffled(after('request', 'refused'))).toBe(true);
    expect(isMuffled(after(...playing, 'paused', 'openSettings'))).toBe(true);
    expect(isMuffled(after('openSettings'))).toBe(false);
    expect(isMuffled(after(...playing, 'paused', 'back'))).toBe(false);
  });

  it('still offers to play without the lock after a visit to the settings', () => {
    expect(after('request', 'refused', 'openSettings', 'back').lockFailed).toBe(true);
  });

  it('takes photos from swimming only, and goes back to it', () => {
    expect(after(...playing, 'openPhoto').name).toBe('photo');
    expect(after(...playing, 'openPhoto', 'back').name).toBe('playing');
    expect(after(...playing, 'openPhoto', 'paused').name).toBe('photo');
    expect(after('openPhoto').name).toBe('title');
    expect(after(...playing, 'paused', 'openPhoto').name).toBe('menu');
    expect(isMuffled(after(...playing, 'openPhoto'))).toBe(false);
  });
});

describe('sleeping', () => {
  const run = (...events: ScreenEvent[]) => events.reduce(nextScreen, INITIAL_SCREEN);

  it('is chosen while swimming or in the menu, and returns to where it was opened when given up', () => {
    expect(run('request', 'granted', 'openSleep').name).toBe('bed');
    expect(run('request', 'granted', 'openSleep', 'back').name).toBe('playing');
    expect(run('request', 'granted', 'paused', 'openSleep', 'back').name).toBe('menu');
    expect(run('openSleep').name).toBe('title');
  });

  it('wakes into swimming, and is not interrupted by losing the pointer lock', () => {
    expect(run('request', 'granted', 'openSleep', 'sleep', 'paused').name).toBe('sleeping');
    expect(run('request', 'granted', 'paused', 'openSleep', 'sleep', 'woke').name).toBe('playing');
  });
});
