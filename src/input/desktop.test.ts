import { afterEach, describe, expect, it, vi } from 'vitest';
import { NO_CONTROLS } from '../sim/flight';
import { createDesktopInput, KeyState } from './desktop';

const held = (...codes: string[]) => {
  const keys = new KeyState();
  for (const code of codes) keys.press(code);
  return keys;
};

describe('KeyState', () => {
  it('maps physical key codes to the values the whale understands', () => {
    expect(held('KeyW', 'KeyD', 'Space').controls()).toEqual({ turn: 1, climb: 1, throttle: 1, dash: 0 });
    expect(held('KeyS', 'KeyA', 'KeyC').controls()).toEqual({ turn: -1, climb: -1, throttle: -1, dash: 0 });
  });

  it('cancels opposite keys', () => {
    expect(held('KeyW', 'KeyS', 'KeyA', 'KeyD', 'Space', 'KeyC').controls()).toEqual(NO_CONTROLS);
  });

  it('forgets every held key on clear', () => {
    const keys = held('KeyW', 'KeyA', 'Space');
    keys.clear();
    expect(keys.controls()).toEqual(NO_CONTROLS);
  });
});

function desktop() {
  const page = new EventTarget();
  vi.stubGlobal('addEventListener', page.addEventListener.bind(page));
  vi.stubGlobal('document', new EventTarget());
  let playing = true;
  const input = createDesktopInput({} as HTMLCanvasElement, {
    isPlaying: () => playing,
    openMenu: () => {},
    lockChanged: () => {},
    lockFailed: () => {},
  });
  const send = (type: string, properties: object = {}, event = Object.assign(new Event(type, { cancelable: true }), properties)) => {
    page.dispatchEvent(event);
    return event;
  };
  return { input, send, pause: () => (playing = false) };
}

describe('createDesktopInput', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('does not steer with movement made while looking around, even if released in the same frame', () => {
    const { input, send } = desktop();
    send('mousemove', { movementX: 10, movementY: 0 });
    send('mousedown', { button: 2 });
    send('mousemove', { movementX: 40, movementY: -20 });
    send('mouseup', { button: 2 });
    const read = input.read();
    expect(read.steerYaw).toBeCloseTo(10 * 0.0022);
    expect(read.steerPitch).toBeCloseTo(0);
    expect(read.lookYaw).toBeCloseTo(40 * 0.0022);
    expect(read.lookPitch).toBeCloseTo(20 * 0.0022);
    expect(input.read().lookYaw).toBe(0);
  });

  it('ignores mouse events that browsers synthesize for a pen or a finger', () => {
    const { input, send } = desktop();
    send('pointermove', { pointerType: 'pen' });
    send('mousemove', { movementX: 40, movementY: 0 });
    expect(input.read().steerYaw).toBe(0);
    send('pointermove', { pointerType: 'mouse' });
    send('mousemove', { movementX: 40, movementY: 0 });
    expect(input.read().steerYaw).toBeCloseTo(40 * 0.0022);
  });

  it('does not steer by NaN in a browser without movementX', () => {
    const { input, send } = desktop();
    send('mousemove');
    const read = input.read();
    expect(read.steerYaw).toBe(0);
    expect(read.steerPitch).toBeCloseTo(0);
  });

  it('swallows the release of a Space pressed during play, so it does not press a menu button', () => {
    const { send, pause } = desktop();
    send('keydown', { code: 'Space' });
    pause();
    expect(send('keyup', { code: 'Space' }).defaultPrevented).toBe(true);
    send('keydown', { code: 'Space' });
    expect(send('keyup', { code: 'Space' }).defaultPrevented).toBe(false);
  });

  it('dashes while the left Shift is held', () => {
    const { input, send } = desktop();
    send('keydown', { code: 'ShiftLeft' });
    expect(input.read().dash).toBe(1);
    send('keyup', { code: 'ShiftLeft' });
    expect(input.read().dash).toBe(0);
  });

  it('leaves the right Shift alone', () => {
    expect(held('ShiftRight').controls()).toEqual(NO_CONTROLS);
  });

  it('stops dashing when both Shifts are up, even if only the right one reports it', () => {
    const { input, send } = desktop();
    send('keydown', { code: 'ShiftLeft', shiftKey: true });
    send('keydown', { code: 'ShiftRight', shiftKey: true });
    send('keyup', { code: 'ShiftRight', shiftKey: true });
    expect(input.read().dash).toBe(1);
    send('keydown', { code: 'ShiftRight', shiftKey: true });
    send('keyup', { code: 'ShiftRight', shiftKey: false });
    expect(input.read().dash).toBe(0);
  });

  it('zooms with the wheel while Shift turns it sideways', () => {
    const { input, send } = desktop();
    send('wheel', { deltaX: 100, deltaY: 0, deltaMode: 0, shiftKey: true });
    expect(input.read().zoom).toBeCloseTo(0.1);
    send('wheel', { deltaX: 100, deltaY: 0, deltaMode: 0, shiftKey: false });
    expect(input.read().zoom).toBe(0);
  });

  it('neither climbs nor presses the button when Space is pressed on a focused button', () => {
    const { input, send } = desktop();
    const onButton = (type: string) => {
      const event = Object.assign(new Event(type, { cancelable: true }), { code: 'Space' });
      Object.defineProperty(event, 'target', { value: { closest: () => ({}) } });
      return send(type, {}, event);
    };
    expect(onButton('keydown').defaultPrevented).toBe(true);
    expect(input.read().climb).toBe(0);
    expect(onButton('keyup').defaultPrevented).toBe(true);
  });

  it('forgets the held Space when the window loses focus', () => {
    const { send, pause } = desktop();
    send('keydown', { code: 'Space' });
    send('blur');
    pause();
    send('keydown', { code: 'Space' });
    expect(send('keyup', { code: 'Space' }).defaultPrevented).toBe(false);
  });
});
