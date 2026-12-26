import { afterEach, describe, expect, it, vi } from 'vitest';
import { IDLE_INPUT } from '../sim/input';
import { createTouchInput, mergeInputs } from './touch';

const element = () =>
  Object.assign(new EventTarget(), {
    setPointerCapture: () => {},
    classList: { toggle: () => {} },
  });

function setup() {
  const page = new EventTarget();
  const doc = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal('addEventListener', page.addEventListener.bind(page));
  vi.stubGlobal('document', doc);
  const canvas = element();
  let playing = true;
  const input = createTouchInput(canvas as unknown as HTMLElement, { isPlaying: () => playing });
  const button = (control: 'climb' | 'throttle' | 'dash', direction: 1 | -1) => {
    const node = element();
    input.hold(node as unknown as HTMLElement, control, direction);
    return node;
  };
  const send = (target: EventTarget, type: string, pointerId: number, x = 0, y = 0, pointerType = 'touch') => {
    const event = Object.assign(new Event(type, { cancelable: true }), {
      pointerId,
      pointerType,
      button: 0,
      clientX: x,
      clientY: y,
    });
    target.dispatchEvent(event);
    return event;
  };
  return {
    input,
    canvas,
    button,
    send,
    page,
    doc,
    down: (id: number, x: number, y: number) => send(canvas, 'pointerdown', id, x, y),
    move: (id: number, x: number, y: number) => send(canvas, 'pointermove', id, x, y),
    up: (id: number) => send(canvas, 'pointerup', id),
    pause: () => (playing = false),
  };
}

describe('createTouchInput', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('turns the whale toward the drag, upward drag raising the nose', () => {
    const { input, down, move } = setup();
    down(1, 100, 100);
    move(1, 140, 80);
    const read = input.read();
    expect(read.steerYaw).toBeCloseTo(40 * 0.005);
    expect(read.steerPitch).toBeCloseTo(20 * 0.004);
    expect(read.lookingAround).toBe(false);
    expect(input.read().steerYaw).toBe(0);
  });

  it('suppresses the mouse events browsers synthesize from touches', () => {
    const { down } = setup();
    expect(down(1, 0, 0).defaultPrevented).toBe(true);
  });

  it('leaves the mouse to the desktop input', () => {
    const { input, canvas, send } = setup();
    send(canvas, 'pointerdown', 1, 0, 0, 'mouse');
    send(canvas, 'pointermove', 1, 50, 0, 'mouse');
    expect(input.read()).toEqual(IDLE_INPUT);
  });

  it('does not jump when a second finger lands or lifts', () => {
    const { input, down, move, up } = setup();
    down(1, 100, 100);
    down(2, 300, 100);
    const landed = input.read();
    expect(landed).toEqual({ ...IDLE_INPUT, lookingAround: true });
    up(2);
    expect(input.read()).toEqual({ ...IDLE_INPUT, lookingAround: true });
    move(1, 100, 100);
    expect(input.read().lookYaw).toBe(0);
  });

  it('looks around with two fingers without steering', () => {
    const { input, down, move } = setup();
    down(1, 100, 100);
    down(2, 200, 100);
    move(1, 120, 90);
    move(2, 220, 90);
    const read = input.read();
    expect(read.lookYaw).toBeCloseTo(20 * 0.008);
    expect(read.lookPitch).toBeCloseTo(10 * 0.008);
    expect(read.zoom).toBeCloseTo(0);
    expect(read.steerYaw).toBe(0);
    expect(read.steerPitch).toBe(0);
  });

  it('moves the camera closer when the fingers spread', () => {
    const { input, down, move } = setup();
    down(1, 100, 100);
    down(2, 200, 100);
    move(2, 300, 100);
    expect(input.read().zoom).toBeCloseTo(Math.log(100 / 200));
  });

  it('keeps the finger left after a pinch from steering until every finger is up', () => {
    const { input, down, move, up } = setup();
    down(1, 100, 100);
    down(2, 200, 100);
    up(1);
    move(2, 230, 100);
    const read = input.read();
    expect(read.steerYaw).toBe(0);
    expect(read.lookYaw).toBeCloseTo(30 * 0.008);
    up(2);
    down(3, 0, 0);
    move(3, 10, 0);
    expect(input.read().steerYaw).toBeCloseTo(10 * 0.005);
  });

  it('holds a button while a finger drags on the screen', () => {
    const { input, button, send, down, move } = setup();
    const faster = button('throttle', 1);
    send(faster, 'pointerdown', 1);
    down(2, 100, 100);
    move(2, 110, 100);
    const read = input.read();
    expect(read.throttle).toBe(1);
    expect(read.steerYaw).toBeCloseTo(10 * 0.005);
    expect(read.lookingAround).toBe(false);
    expect(input.read().throttle).toBe(1);
    send(faster, 'pointerup', 1);
    expect(input.read().throttle).toBe(0);
  });

  it('cancels opposite buttons, and stays held while another finger is on the button', () => {
    const { input, button, send } = setup();
    const rise = button('climb', 1);
    const sink = button('climb', -1);
    send(rise, 'pointerdown', 1);
    send(rise, 'pointerdown', 2);
    send(sink, 'pointerdown', 3);
    expect(input.read().climb).toBe(0);
    send(sink, 'pointerup', 3);
    send(rise, 'pointerup', 1);
    expect(input.read().climb).toBe(1);
  });

  it.each(['pointercancel', 'lostpointercapture'])('lets go on %s', (type) => {
    const { input, button, send, canvas, down, move } = setup();
    const rise = button('climb', 1);
    send(rise, 'pointerdown', 1);
    down(2, 0, 0);
    send(rise, type, 1);
    send(canvas, type, 2);
    move(2, 50, 0);
    expect(input.read()).toEqual(IDLE_INPUT);
  });

  it.each([
    ['rotation', (s: ReturnType<typeof setup>) => s.page.dispatchEvent(new Event('orientationchange'))],
    ['losing focus', (s: ReturnType<typeof setup>) => s.page.dispatchEvent(new Event('blur'))],
    [
      'hiding the tab',
      (s: ReturnType<typeof setup>) => {
        s.doc.hidden = true;
        s.doc.dispatchEvent(new Event('visibilitychange'));
      },
    ],
    ['releaseAll', (s: ReturnType<typeof setup>) => s.input.releaseAll()],
  ])('forgets every finger on %s', (_, interrupt) => {
    const s = setup();
    s.send(s.button('climb', 1), 'pointerdown', 1);
    s.down(2, 0, 0);
    s.move(2, 30, 0);
    interrupt(s);
    s.move(2, 60, 0);
    expect(s.input.read()).toEqual(IDLE_INPUT);
  });

  it('drops the drag but not the buttons when the pointer lock changes', () => {
    const { input, button, send, down, move, doc } = setup();
    send(button('climb', 1), 'pointerdown', 1);
    down(2, 100, 100);
    // ロック中は指の clientX が固定されるので、解除の直後に座標が飛ぶ
    doc.dispatchEvent(new Event('pointerlockchange'));
    move(2, 500, 100);
    expect(input.read()).toEqual({ ...IDLE_INPUT, climb: 1 });
  });

  it('ignores fingers put down outside play', () => {
    const { input, button, send, down, move, pause } = setup();
    const rise = button('climb', 1);
    pause();
    send(rise, 'pointerdown', 1);
    down(2, 0, 0);
    move(2, 30, 0);
    expect(input.read()).toEqual(IDLE_INPUT);
  });
});

describe('mergeInputs', () => {
  it('dashes while either device does', () => {
    expect(mergeInputs(IDLE_INPUT, { ...IDLE_INPUT, dash: 1 }).dash).toBe(1);
    expect(mergeInputs({ ...IDLE_INPUT, dash: 1 }, { ...IDLE_INPUT, dash: 1 }).dash).toBe(1);
  });

  it('adds up both devices, keeping the controls within range', () => {
    const a = { ...IDLE_INPUT, throttle: 1, turn: 1, steerYaw: 0.1, zoom: 0.2 };
    const b = { ...IDLE_INPUT, throttle: 1, climb: -1, steerYaw: 0.2, lookingAround: true, lookPitch: 0.3 };
    const merged = mergeInputs(a, b);
    expect(merged).toMatchObject({ throttle: 1, turn: 1, climb: -1, zoom: 0.2, lookPitch: 0.3, lookingAround: true });
    expect(merged.steerYaw).toBeCloseTo(0.3);
  });
});
