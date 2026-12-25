import { describe, expect, it, vi } from 'vitest';
import { createTapHold, HOLD_SECONDS } from './tapHold';

function setup(holds = true) {
  const tap = vi.fn();
  const hold = vi.fn();
  return { tap, hold, button: createTapHold({ tap, hold, holds: () => holds }) };
}

describe('a key or a button which may be held', () => {
  it('taps on release when it was let go soon', () => {
    const { tap, hold, button } = setup();
    button.down();
    button.step(HOLD_SECONDS / 2);
    expect(tap).not.toHaveBeenCalled();
    button.up();
    expect(tap).toHaveBeenCalledOnce();
    expect(hold).not.toHaveBeenCalled();
  });

  it('holds once when it is kept down, without tapping', () => {
    const { tap, hold, button } = setup();
    button.down();
    for (let i = 0; i < 20; i++) button.step(HOLD_SECONDS / 5);
    button.up();
    expect(hold).toHaveBeenCalledOnce();
    expect(tap).not.toHaveBeenCalled();
  });

  it('taps at once where holding means nothing', () => {
    const { tap, button } = setup(false);
    button.down();
    expect(tap).toHaveBeenCalledOnce();
    button.up();
    expect(tap).toHaveBeenCalledOnce();
  });

  it('forgets a hold which has lost its meaning on the way', () => {
    const tap = vi.fn();
    const hold = vi.fn();
    let holds = true;
    const button = createTapHold({ tap, hold, holds: () => holds });
    button.down();
    holds = false;
    button.step(HOLD_SECONDS * 2);
    button.up();
    expect(hold).not.toHaveBeenCalled();
    expect(tap).not.toHaveBeenCalled();
  });

  it('does nothing when it is cancelled', () => {
    const { tap, hold, button } = setup();
    button.down();
    button.cancel();
    button.step(HOLD_SECONDS * 2);
    button.up();
    expect(tap).not.toHaveBeenCalled();
    expect(hold).not.toHaveBeenCalled();
  });
});
