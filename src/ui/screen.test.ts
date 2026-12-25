import { describe, expect, it } from 'vitest';
import { INITIAL_SCREEN, nextScreen, type Screen, type ScreenEvent } from './screen';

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

  it('goes back to the title from the menu', () => {
    expect(after(...playing, 'paused', 'toTitle', 'paused').name).toBe('title');
  });
});
