import { describe, expect, it } from 'vitest';
import { createQualityControl, QUALITY } from './quality';

const FAST = 1 / 60;
const SLOW = 1 / 30;

function run(control: ReturnType<typeof createQualityControl>, seconds: number, frame: number, busy = false) {
  let changes = 0;
  for (let t = 0; t < seconds; t += frame) if (control.frame(frame, busy)) changes++;
  return changes;
}

function createStorage() {
  const saved = new Map<string, string>();
  const storage = {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => void saved.set(key, value),
  };
  return () => storage as Storage;
}

const auto = (storage = createStorage()) => {
  const control = createQualityControl(storage);
  control.choose('auto');
  return control;
};

describe('a chosen level', () => {
  it('starts high, and reports only real changes', () => {
    const control = createQualityControl(createStorage());
    expect(control.current).toEqual(QUALITY.high);
    expect(control.choose('high')).toBe(false);
    expect(control.choose('low')).toBe(true);
    expect(control.current).toEqual(QUALITY.low);
  });

  it('does not move with slow frames', () => {
    const control = createQualityControl(createStorage());
    control.choose('medium');
    expect(run(control, 60, SLOW)).toBe(0);
    expect(control.current).toEqual(QUALITY.medium);
  });
});

describe('automatic quality', () => {
  it('ignores the slowness right after the start', () => {
    const control = auto();
    expect(run(control, 3, SLOW)).toBe(0);
  });

  it('lowers the resolution first while frames stay slow, down to the low level', () => {
    const control = auto();
    run(control, 6, SLOW);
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

  it.each([6, 2])('drops to the low level within a few seconds at %i fps', (fps) => {
    const control = auto();
    run(control, 9, 1 / fps);
    expect(control.current).toEqual(QUALITY.low);
  });

  it('jumps as far as the frame time asks', () => {
    const control = auto();
    run(control, 8, 1 / 30);
    expect(control.current.scale).toBe(0.76);
  });

  it('does not decide from only a few long frames', () => {
    const control = auto();
    run(control, 8, FAST);
    for (let i = 0; i < 5; i++) control.frame(1.5, false);
    expect(control.current).toEqual(QUALITY.high);
  });

  it.each(['"length"', '"map"', '1.5', '-1', '9', 'null'])('starts high when the saved step is %s', (step) => {
    const storage = createStorage();
    storage().setItem('whales.quality.steps', `{"pictureBook":${step}}`);
    expect(auto(storage).current).toEqual(QUALITY.high);
  });

  it('ignores a couple of long stalls in a row', () => {
    const control = auto();
    run(control, 8, FAST);
    for (let i = 0; i < 3; i++) {
      control.frame(1.5, false);
      control.frame(1.5, false);
      expect(run(control, 3, FAST)).toBe(0);
    }
    expect(control.current).toEqual(QUALITY.high);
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
    run(control, 6, SLOW);
    const lowered = control.current.scale;
    run(control, 6, FAST);
    expect(control.current.scale).toBe(lowered);
    run(control, 30, FAST);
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

  it('returns to the level it had chosen when chosen anew', () => {
    const control = auto();
    run(control, 60, SLOW);
    control.choose('high');
    expect(control.current).toEqual(QUALITY.high);
    control.choose('auto');
    expect(control.current).toEqual(QUALITY.low);
  });
});

describe('automatic quality on a 60 Hz screen', () => {
  /** 高では work 秒かかり、vsync で 1/60 の倍数に切り上がる機械 */
  function swim(control: ReturnType<typeof createQualityControl>, work: number, seconds: number) {
    let changes = 0;
    for (let t = 0; t < seconds; ) {
      const frame = Math.ceil(work * control.current.scale ** 2 * 60 - 1e-9) / 60;
      if (control.frame(frame, false)) changes++;
      t += frame;
    }
    return changes;
  }

  it.each([0.018, 0.02, 0.025, 0.035])('stops moving between steps when high takes %f s', (work) => {
    const control = auto();
    swim(control, work, 300);
    expect(swim(control, work, 900)).toBe(0);
  });

  /** 1 フレームが平均 work 秒で、間隔が 1/60 と 1/30 に混ざる機械 */
  function mixed(control: ReturnType<typeof createQualityControl>, work: number, seconds: number, hitch = 0) {
    let owed = 0;
    for (let t = 0, i = 0; t < seconds; i++) {
      owed += work;
      let frame = Math.max(1, Math.floor(owed * 60 + 1e-9)) / 60;
      owed -= frame;
      if (hitch && i % 100 === 99) frame = hitch;
      control.frame(frame, false);
      t += frame;
    }
  }

  it.each([0.022, 0.024])('lowers when vsync mixes 60 and 30 fps at %f s a frame', (work) => {
    const control = auto();
    mixed(control, work, 10);
    expect(control.current.scale).toBeLessThan(1);
  });

  it('is not misled by a hitch now and then', () => {
    const control = auto();
    mixed(control, 1 / 60, 60, 0.2);
    expect(control.current).toEqual(QUALITY.high);
  });

  it('remembers what was too much across a change of style', () => {
    const control = auto();
    swim(control, 0.02, 300);
    const scale = control.current.scale;
    control.style('realistic');
    control.style('pictureBook');
    expect(swim(control, 0.02, 600)).toBe(0);
    expect(control.current.scale).toBe(scale);
  });
});

describe('automatic quality on a slower screen', () => {
  it.each([48, 50])('keeps a fast machine high at %i Hz', (hz) => {
    const control = auto();
    // 実際の間隔は画面の周期の前後に揺れる
    for (let t = 0, i = 0; t < 120; i++) {
      const frame = 1 / hz + (i % 2 ? 0.0005 : -0.0003);
      control.frame(frame, false);
      t += frame;
    }
    expect(control.current).toEqual(QUALITY.high);
  });
});

describe('automatic quality for each style', () => {
  it('lets the realistic style run at 30 frames a second', () => {
    const control = auto();
    control.style('realistic');
    expect(run(control, 30, 1 / 30)).toBe(0);
    run(control, 10, 1 / 20);
    expect(control.current.scale).toBeLessThan(1);
  });

  it('keeps a level for each style', () => {
    const control = auto();
    run(control, 30, 1 / 10);
    expect(control.style('realistic')).toBe(true);
    expect(control.current).toEqual(QUALITY.high);
    expect(control.style('pictureBook')).toBe(true);
    expect(control.current).toEqual(QUALITY.low);
  });

  it('starts at the level it chose last time', () => {
    const storage = createStorage();
    run(auto(storage), 30, 1 / 10);
    expect(auto(storage).current).toEqual(QUALITY.low);
  });

  it('leaves a chosen level as it is when the style changes', () => {
    const control = auto();
    control.choose('medium');
    expect(control.style('realistic')).toBe(false);
    expect(control.current).toEqual(QUALITY.medium);
  });

  it('starts high when nothing can be read or saved', () => {
    const control = createQualityControl(() => {
      throw new Error('blocked');
    });
    control.choose('auto');
    expect(control.current).toEqual(QUALITY.high);
    run(control, 30, 1 / 10);
    expect(control.current).toEqual(QUALITY.low);
  });
});

describe('MSAA', () => {
  it('keeps four samples while only the resolution goes down', () => {
    const storage = createStorage();
    const seen = [0, 1, 2, 3, 4].map((step) => {
      storage().setItem('whales.quality.steps', JSON.stringify({ pictureBook: step }));
      return auto(storage).current.samples;
    });
    expect(seen).toEqual([4, 4, 4, 2, 2]);
    expect([QUALITY.high, QUALITY.medium, QUALITY.low].map((q) => q.samples)).toEqual([4, 2, 2]);
  });
});
