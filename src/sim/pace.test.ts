import { describe, expect, it } from 'vitest';
import { MAX_DT } from './flight';
import { createDrawPace, frameTimes, timeSteps } from './pace';

describe('timeSteps', () => {
  const total = (elapsed: number) => {
    const { count, dt } = timeSteps(elapsed);
    return count * dt;
  };

  it('takes a short frame in one step', () => {
    expect(timeSteps(1 / 60)).toEqual({ count: 1, dt: 1 / 60 });
    expect(timeSteps(0)).toEqual({ count: 1, dt: 0 });
  });

  it('keeps up with real time in steps the physics can take', () => {
    for (const elapsed of [0.11, 0.2, 0.25]) {
      expect(total(elapsed)).toBeCloseTo(elapsed);
      expect(timeSteps(elapsed).dt).toBeLessThanOrEqual(MAX_DT);
    }
  });

  it('does not jump after a long pause', () => {
    expect(total(30)).toBeCloseTo(0.25);
  });

  it('keeps up with real time while the rift is opening, but not so far that the opening is skipped', () => {
    expect(timeSteps(0.2, 'opening').count * timeSteps(0.2, 'opening').dt).toBeCloseTo(0.2);
    const { count, dt } = timeSteps(3, 'opening');
    expect(count * dt).toBeCloseTo(0.25);
  });

  it('keeps up with a much slower machine while the rift is crossing', () => {
    for (const [elapsed, expected] of [[0.8, 0.8], [30, 1]] as const) {
      const { count, dt } = timeSteps(elapsed, 'diving');
      expect(count * dt).toBeCloseTo(expected);
      expect(dt).toBeLessThanOrEqual(MAX_DT + 1e-9);
    }
  });
});

describe('frameTimes', () => {
  it('splits a slow frame into times that end at now', () => {
    const { from, times } = frameTimes(1000, 1200, 'idle');
    expect(from).toBe(1000);
    expect(times).toHaveLength(2);
    expect(times[0]).toBeCloseTo(1100);
    expect(times[1]).toBe(1200);
  });

  it('forgets the time it cannot catch up with', () => {
    const { from, times } = frameTimes(1000, 31000, 'idle');
    expect(from).toBeCloseTo(30750);
    expect(times).toHaveLength(3);
  });

  it('takes a frame that did not move as one step', () => {
    expect(frameTimes(1000, 990, 'idle')).toEqual({ from: 1000, times: [990] });
  });
});

describe('createDrawPace', () => {
  /** ふだん泳いで、描画に frame 秒かかることを覚えさせる */
  function swum(frame: number) {
    const pace = createDrawPace();
    for (let i = -19; i <= 0; i++) pace.shouldDraw(i * frame, frame, false);
    return pace;
  }

  /** 描いたフレームは cost 秒、描かないフレームは 1/60 秒かかる機械で、busy の間に描いた回数と経過を返す */
  function run(cost: number, seconds: number, busy = true) {
    const pace = swum(cost);
    let now = cost;
    let interval = cost;
    let drawn = 0;
    let frames = 0;
    while (now < seconds) {
      const draws = pace.shouldDraw(now, interval, busy);
      if (draws) drawn++;
      frames++;
      interval = draws ? cost : 1 / 60;
      now += interval;
    }
    return { drawn, frames };
  }

  it('draws every frame while nothing is being prepared', () => {
    const { drawn, frames } = run(0.5, 5, false);
    expect(drawn).toBe(frames);
  });

  it('draws every frame on a fast machine', () => {
    const { drawn, frames } = run(1 / 60, 5);
    expect(drawn).toBe(frames);
  });

  it('does not take a stall during the preparation for slow drawing', () => {
    const pace = swum(1 / 60);
    expect(pace.shouldDraw(1 / 60, 1 / 60, true)).toBe(true);
    expect(pace.shouldDraw(1, 1, true)).toBe(true);
    expect(pace.shouldDraw(2, 1, true)).toBe(true);
  });

  it('leaves most of the time to the preparation when drawing is slow', () => {
    for (const cost of [0.06, 0.3, 1]) {
      const { drawn, frames } = run(cost, 10);
      expect(drawn * cost).toBeLessThan(10 * 0.3);
      expect(frames - drawn).toBeGreaterThan(200);
    }
  });

  it('keeps drawing now and then, so that the screen is not frozen', () => {
    expect(run(0.3, 10).drawn).toBeGreaterThanOrEqual(5);
  });

  it('does not count the frames in which it was not asked to draw', () => {
    const pace = createDrawPace();
    // メニューでは描く必要が時々しか無いので、呼ばれる直前のフレームは描いていない
    let now = 0;
    for (let i = 0; i < 9; i++) {
      pace.shouldDraw((now += 1), 0.016, false);
      pace.shouldDraw((now += 0.3), 0.3, false);
    }
    for (let i = 0; i < 9; i++) {
      now += 2;
      pace.shouldDraw(now, 0.016, false);
    }
    expect(pace.shouldDraw((now += 2), 0.016, true)).toBe(true);
    expect(pace.shouldDraw((now += 0.016), 0.016, true)).toBe(false);
  });

  it('goes back to every frame when the preparation ends', () => {
    const pace = swum(0.5);
    pace.shouldDraw(0.5, 0.5, true);
    expect(pace.shouldDraw(1, 0.5, true)).toBe(false);
    expect(pace.shouldDraw(1.02, 0.016, false)).toBe(true);
  });
});
