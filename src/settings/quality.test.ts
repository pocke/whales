import { describe, expect, it } from 'vitest';
import { createQualityControl, QUALITY, settingsFor } from './quality';
import { SETTINGS } from './settings';

const FAST = 1 / 60;
const SLOW = 1 / 30;

function run(control: ReturnType<typeof createQualityControl>, seconds: number, frame: number, busy = false) {
  let changes = 0;
  for (let t = 0; t < seconds; t += frame) if (control.frame(frame, busy)) changes++;
  return changes;
}

const auto = () => {
  const control = createQualityControl();
  control.choose('auto');
  return control;
};

describe('a chosen level', () => {
  it('starts high, and reports only real changes', () => {
    const control = createQualityControl();
    expect(control.current).toEqual(QUALITY.high);
    expect(control.choose('high')).toBe(false);
    expect(control.choose('low')).toBe(true);
    expect(control.current).toEqual(QUALITY.low);
  });

  it('does not move with slow frames', () => {
    const control = createQualityControl();
    control.choose('medium');
    expect(run(control, 60, SLOW)).toBe(0);
    expect(control.current).toEqual(QUALITY.medium);
  });
});

describe('automatic quality', () => {
  it('ignores the slowness right after the start', () => {
    const control = auto();
    expect(run(control, 5, SLOW)).toBe(0);
  });

  it('lowers the resolution first while frames stay slow, down to the low level', () => {
    const control = auto();
    run(control, 9, SLOW);
    expect(control.current.scale).toBeLessThan(1);
    expect(control.current.seabed).toBe(1);
    run(control, 60, SLOW);
    expect(control.current).toEqual(QUALITY.low);
  });

  it('ignores slow frames while busy and right after it', () => {
    const control = auto();
    run(control, 8, FAST);
    expect(run(control, 30, SLOW, true)).toBe(0);
    expect(run(control, 1, SLOW)).toBe(0);
  });

  it('ignores a single long stall', () => {
    const control = auto();
    run(control, 8, FAST);
    control.frame(2, false);
    expect(run(control, 1, FAST)).toBe(0);
    expect(control.current).toEqual(QUALITY.high);
  });

  it('raises the level again only after a long stretch of fast frames', () => {
    const control = auto();
    run(control, 9, SLOW);
    const lowered = control.current.scale;
    run(control, 6, FAST);
    expect(control.current.scale).toBe(lowered);
    run(control, 20, FAST);
    expect(control.current).toEqual(QUALITY.high);
  });

  it('waits longer each time raising turns out to be too much', () => {
    const control = auto();
    // 高いと遅く、下げると速い機械
    const changes = (seconds: number) => {
      let count = 0;
      for (let t = 0; t < seconds; ) {
        const frame = control.current.scale === 1 ? SLOW : FAST;
        if (control.frame(frame, false)) count++;
        t += frame;
      }
      return count;
    };
    const early = changes(120);
    const late = changes(600) / 5;
    expect(late).toBeLessThan(early / 2);
  });

  it('starts from high again when chosen anew', () => {
    const control = auto();
    run(control, 60, SLOW);
    control.choose('high');
    control.choose('auto');
    expect(control.current).toEqual(QUALITY.high);
  });
});

describe('settingsFor', () => {
  const initial = (coarse: boolean) => settingsFor(coarse).find((d) => d.key === 'quality')?.initial;

  it('starts in automatic quality on touch devices, and high elsewhere', () => {
    expect(initial(true)).toBe('auto');
    expect(initial(false)).toBe('high');
    expect(settingsFor(false)).toHaveLength(SETTINGS.length);
  });
});
