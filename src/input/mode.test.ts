import { afterEach, describe, expect, it, vi } from 'vitest';
import { watchInputMode, type InputMode } from './mode';

function setup(coarse: boolean) {
  const page = new EventTarget();
  vi.stubGlobal('addEventListener', page.addEventListener.bind(page));
  const changes: InputMode[] = [];
  const mode = watchInputMode(coarse, (next) => changes.push(next));
  const send = (type: string, pointerType?: string) =>
    page.dispatchEvent(Object.assign(new Event(type), { pointerType }));
  return { mode, send, changes };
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
    send('keydown');
    send('pointerdown', 'pen');
    send('pointermove', 'mouse');
    expect(mode.current).toBe('desktop');
    expect(changes).toEqual(['touch', 'desktop', 'touch', 'desktop']);
  });
});
