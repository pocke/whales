import { afterEach, describe, expect, it, vi } from 'vitest';
import { watchInputMode, type InputMode } from './mode';

function setup(coarse: boolean) {
  const page = new EventTarget();
  vi.stubGlobal('addEventListener', page.addEventListener.bind(page));
  const doc = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal('document', doc);
  const changes: InputMode[] = [];
  const mode = watchInputMode(coarse, (next) => changes.push(next));
  const send = (type: string, pointerType?: string, properties: object = {}) =>
    page.dispatchEvent(Object.assign(new Event(type), { pointerType, pointerId: 1, ...properties }));
  return { mode, send, changes, doc };
}

describe('watchInputMode', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('starts from the primary pointer of the device', () => {
    expect(setup(true).mode.current).toBe('touch');
    expect(setup(false).mode.current).toBe('desktop');
  });

  it('follows whichever device was used last, reporting only changes', () => {
    const { mode, send, changes } = setup(false);
    send('pointerdown', 'touch');
    send('pointermove', 'touch');
    send('pointerup', 'touch');
    send('keydown');
    send('pointerdown', 'pen');
    send('pointerup', 'pen');
    send('pointermove', 'mouse');
    expect(mode.current).toBe('desktop');
    expect(changes).toEqual(['touch', 'desktop', 'touch', 'desktop']);
  });

  it('ignores a mouse that moves while a finger is down', () => {
    const { mode, send } = setup(true);
    send('pointerdown', 'touch');
    send('pointermove', 'mouse', { pointerId: 2 });
    expect(mode.current).toBe('touch');
    send('pointercancel', 'touch');
    send('pointermove', 'mouse', { pointerId: 2 });
    expect(mode.current).toBe('desktop');
  });

  it('forgets the fingers when the tab is hidden', () => {
    const { mode, send, doc } = setup(true);
    send('pointerdown', 'touch');
    doc.hidden = true;
    doc.dispatchEvent(new Event('visibilitychange'));
    send('pointermove', 'mouse', { pointerId: 2 });
    expect(mode.current).toBe('desktop');
  });

  it('ignores the auto repeat of a key held down', () => {
    const { mode, send } = setup(true);
    send('keydown', undefined, { repeat: true });
    expect(mode.current).toBe('touch');
  });
});
