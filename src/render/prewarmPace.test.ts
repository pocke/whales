import { describe, expect, it } from 'vitest';
import { createPrewarmPace } from './prewarmPace';

/** 普段は 16ms のフレームで、work が呼ばれた次のフレームだけ stretch だけ延びる偽の時計 */
function setup() {
  let now = 0;
  let pending = 0;
  const pace = createPrewarmPace(async () => {
    now += 16 + pending;
    pending = 0;
    return now;
  });
  const run = (stretch: number, counts: () => boolean = () => true) =>
    pace.measure(async () => void (pending = stretch), counts);
  return { pace, run };
}

describe('createPrewarmPace', () => {
  it('keeps going while each step hardly stretches a frame', async () => {
    const { pace, run } = setup();
    for (let i = 0; i < 20; i++) await run(6);
    expect(pace.halted).toBe(false);
    expect(pace.trusted).toBe(true);
  });

  it('stops after two stretched steps', async () => {
    const { pace, run } = setup();
    await run(17);
    expect(pace.halted).toBe(false);
    await run(17);
    expect(pace.halted).toBe(true);
  });

  it('stops after one step which freezes the frames', async () => {
    const { pace, run } = setup();
    await run(120);
    expect(pace.halted).toBe(true);
  });

  // GC などでたまたま延びた回があっても、離れていれば止めない
  it('forgets a stretched step after ten even ones', async () => {
    const { pace, run } = setup();
    for (let i = 0; i < 3; i++) {
      await run(20);
      for (let even = 0; even < 10; even++) await run(0);
    }
    expect(pace.halted).toBe(false);
  });

  it('stops when two of a few steps stretched, with even ones between them', async () => {
    const { pace, run } = setup();
    await run(20);
    for (let even = 0; even < 5; even++) await run(0);
    await run(20);
    expect(pace.halted).toBe(true);
  });

  it('stops at once after one step which drops two frames', async () => {
    const { pace, run } = setup();
    await run(33);
    expect(pace.halted).toBe(true);
  });

  it('leaves half a second between steps', async () => {
    const starts: number[] = [];
    let now = 0;
    const spaced = createPrewarmPace(async () => (now += 16));
    for (let i = 0; i < 3; i++) await spaced.measure(async () => void starts.push(now), () => true);
    expect(starts[1]! - starts[0]!).toBeGreaterThanOrEqual(500);
    expect(starts[2]! - starts[1]!).toBeGreaterThanOrEqual(500);
  });

  /** work を始めた時刻の間隔 */
  async function intervals(steps: number, stretchAt = -1) {
    let now = 0;
    let pending = 0;
    const pace = createPrewarmPace(async () => {
      now += 16 + pending;
      pending = 0;
      return now;
    });
    const starts: number[] = [];
    for (let i = 0; i < steps; i++) {
      await pace.measure(
        async () => {
          starts.push(now);
          if (i === stretchAt) pending = 20;
        },
        () => true,
      );
    }
    return starts.slice(1).map((start, i) => start - starts[i]!);
  }

  it('shortens the gap step by step while the frames stay even', async () => {
    const gaps = await intervals(16);
    expect(gaps[0]).toBeGreaterThanOrEqual(500);
    expect(gaps.some((gap) => gap >= 250 && gap < 500)).toBe(true);
    expect(gaps.some((gap) => gap >= 100 && gap < 250)).toBe(true);
    // 最後は、フレームが揃うのを待つだけ
    expect(gaps.at(-1)).toBeLessThan(200);
    expect(gaps.at(-1)).toBeLessThan(gaps[0]! / 3);
    for (let i = 1; i < gaps.length; i++) expect(gaps[i]).toBeLessThanOrEqual(gaps[i - 1]!);
  });

  it('goes back to the longest gap after a stretched step', async () => {
    const gaps = await intervals(16, 12);
    expect(gaps[11]).toBeLessThan(250);
    expect(gaps[12]).toBeGreaterThanOrEqual(500);
  });

  it('waits for the frames to be even before a step', async () => {
    // 30 フレーム目までは、3 回に 1 回が長い
    let now = 0;
    let frames = 0;
    let started = 0;
    const pace = createPrewarmPace(async () => (now += ++frames <= 30 && frames % 3 === 0 ? 40 : 16));
    await pace.measure(async () => void (started = frames), () => true);
    expect(started).toBeGreaterThan(30);
  });

  it('gives up the step when it is no longer allowed while waiting', async () => {
    const { pace } = setup();
    let allowed = 3;
    let worked = false;
    const ran = await pace.measure(async () => void (worked = true), () => true, () => allowed-- > 0);
    expect(ran).toBe(false);
    expect(worked).toBe(false);
  });

  // 非表示の間は requestAnimationFrame が止まり、戻った最初の間隔が長くなる
  it('does not judge a step during which the page was hidden', async () => {
    let now = 0;
    let pending = 0;
    let hides = 0;
    const pace = createPrewarmPace(
      async () => {
        now += 16 + pending;
        pending = 0;
        return now;
      },
      () => hides,
    );
    await pace.measure(async () => void ((pending = 60_000), hides++), () => true);
    expect(pace.halted).toBe(false);
  });

  it('does not judge a step during which the screen changed', async () => {
    const { pace, run } = setup();
    await run(120, () => false);
    expect(pace.halted).toBe(false);
  });
});
