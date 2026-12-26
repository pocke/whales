import { describe, expect, it } from 'vitest';
import {
  createWhale,
  CRUISE_SPEED,
  DASH_SPEED,
  NO_CONTROLS,
  PITCH_LIMIT,
  stepWhale,
  swimStrength,
  type WhaleState,
} from './flight';
import { createKick, kickSurge, stepTailBeat } from './kick';

const SPECIES_CASES = [
  { name: 'blue', tempo: 0.75, length: 25, beats: [1.8, 3], seconds: [1, 1.6] },
  { name: 'humpback', tempo: 1, length: 14, beats: [2.5, 3.6], seconds: [1, 1.5] },
  { name: 'sperm', tempo: 0.85, length: 14, beats: [2.3, 3.4], seconds: [1, 1.5] },
  { name: 'orca', tempo: 1.45, length: 7, beats: [3.2, 4.6], seconds: [0.9, 1.4] },
  { name: 'narwhal', tempo: 1.8, length: 4.3, beats: [3.4, 5], seconds: [0.9, 1.4] },
] as const;

const deep = () => -2000;

function cruising(tempo = 1, length = 14, phase = 0, y = 500): WhaleState {
  const whale = createWhale(y);
  whale.tempo = tempo;
  whale.bodyLength = length;
  whale.swimPhase = phase;
  return whale;
}

/** 1 ステップごとの、描く尾の位相の進み */
function record(whale: WhaleState, dash: number, seconds: number, dt = 1 / 60) {
  return Array.from({ length: Math.round(seconds / dt) }, () => {
    const from = whale.swimPhase;
    stepWhale(whale, { ...NO_CONTROLS, dash }, dt, deep);
    return {
      advance: (whale.swimPhase - from) * whale.tempo,
      amount: whale.kick.amount,
      strength: swimStrength(whale),
      surge: kickSurge(whale, whale.tempo),
      speed: whale.speed,
    };
  });
}

/** 蹴りが効いている間の往復の回数と秒数 */
const kicking = (frames: ReturnType<typeof record>) => {
  const strong = frames.filter((f) => f.amount > 0.1);
  return { beats: strong.reduce((sum, f) => sum + f.advance, 0) / (2 * Math.PI), seconds: strong.length / 60 };
};

const peak = (frames: ReturnType<typeof record>) => Math.max(...frames.map((f) => f.amount));

describe('the kick at the start of a dash', () => {
  it.each(SPECIES_CASES)('beats the tail a few times for a $name', ({ tempo, length, beats, seconds }) => {
    const { beats: count, seconds: time } = kicking(record(cruising(tempo, length), 1, 3));
    expect(count).toBeGreaterThan(beats[0]);
    expect(count).toBeLessThan(beats[1]);
    expect(time).toBeGreaterThan(seconds[0]);
    expect(time).toBeLessThan(seconds[1]);
  });

  it.each(SPECIES_CASES)('never jumps the tail of a $name', ({ tempo, length }) => {
    const frames = record(cruising(tempo, length), 1, 3);
    for (const [i, { advance }] of frames.entries()) {
      expect(advance).toBeGreaterThan(0);
      expect(advance).toBeLessThan(0.45);
      if (i > 0) expect(Math.abs(advance - frames[i - 1].advance)).toBeLessThan(0.15);
    }
  });

  it('folds the flippers more slowly than the tail starts to beat', () => {
    const whale = cruising();
    record(whale, 1, 0.07);
    expect(whale.kick.brace).toBeLessThan(0.4);
    expect(whale.kick.brace).toBeLessThan(whale.kick.amount / 2);
    record(whale, 1, 0.5);
    expect(whale.kick.brace).toBeGreaterThan(0.8);
    record(whale, 0, 2);
    expect(whale.kick.brace).toBeLessThan(0.01);
  });

  it('shows within 0.15 s of the press', () => {
    const kicked = record(cruising(), 1, 0.15).at(-1)!;
    const usual = record(cruising(), 0, 0.15).at(-1)!;
    expect(kicked.advance).toBeGreaterThan(usual.advance * 4);
    expect(kicked.strength).toBeGreaterThan(usual.strength * 1.25);
  });

  it('widens the beat and then settles to the usual dash', () => {
    const whale = cruising();
    const frames = record(whale, 1, 5);
    const widest = Math.max(...frames.map((f) => f.strength));
    const settled = frames.at(-1)!;
    expect(widest).toBeGreaterThan(settled.strength * 1.25);
    expect(widest).toBeLessThan(2.4);
    expect(settled.amount).toBeLessThan(0.01);
    expect(settled.advance).toBeLessThan(0.1);
  });

  it.each(SPECIES_CASES.flatMap((s) => Array.from({ length: 16 }, (_, i) => (i * Math.PI) / 8).map((phase) => ({ ...s, phase }))))(
    'speeds up without ever slowing and reaches 90% in about a second ($name, phase $phase)',
    ({ tempo, length, phase }) => {
      const frames = record(cruising(tempo, length, phase), 1, 2);
      let previous = CRUISE_SPEED;
      for (const { speed } of frames) {
        expect(speed).toBeGreaterThan(previous);
        previous = speed;
      }
      const reached = (frames.findIndex((f) => f.speed >= CRUISE_SPEED + 0.9 * (DASH_SPEED - CRUISE_SPEED)) + 1) / 60;
      expect(reached).toBeGreaterThanOrEqual(0.8);
      expect(reached).toBeLessThan(1.1);
    },
  );

  it('gains speed in pushes that follow the beats', () => {
    const frames = record(cruising(), 1, 1.2);
    // 足りない分に対して 1 ステップで詰めた割合
    const gains = frames.slice(1).map((f, i) => (f.speed - frames[i].speed) / (DASH_SPEED - frames[i].speed));
    const settled = gains.slice(10, 60);
    expect(Math.max(...settled)).toBeGreaterThan(Math.min(...settled) * 2);
    expect(Math.max(...frames.map((f) => f.surge))).toBeGreaterThan(0.7);
  });

  it('kicks weakly when pressed again while still fast', () => {
    const whale = cruising();
    record(whale, 1, 3);
    record(whale, 0, 0.3);
    expect(peak(record(whale, 1, 1))).toBeLessThan(0.6);
  });

  it('hardly kicks when already at the dash speed', () => {
    const whale = cruising();
    whale.speed = DASH_SPEED - 2;
    expect(peak(record(whale, 1, 1))).toBe(0);
  });

  it('eases out when let go of in the middle of the kick', () => {
    const whale = cruising();
    const held = record(whale, 1, 0.5);
    const frames = [...held, ...record(whale, 0, 1.5)];
    for (let i = held.length; i < frames.length; i++) {
      expect(frames[i].amount).toBeLessThanOrEqual(frames[i - 1].amount);
      expect(Math.abs(frames[i].advance - frames[i - 1].advance)).toBeLessThan(0.15);
      expect(Math.abs(frames[i].strength - frames[i - 1].strength)).toBeLessThan(0.15);
    }
    expect(frames.at(-1)!.amount).toBeLessThan(0.01);
  });

  it('does not jump through the water or along a leap', () => {
    const whale = cruising(1, 14, 0, -60);
    whale.pitch = whale.targetPitch = PITCH_LIMIT;
    let previous: number | undefined;
    let leapt = false;
    for (let i = 0; i < 600; i++) {
      const from = whale.swimPhase;
      const amount = whale.kick.amount;
      // 水の中で押し直し続け、跳んでいる間にも押し直す
      stepWhale(whale, { ...NO_CONTROLS, dash: i % 90 < 60 ? 1 : 0 }, 1 / 60, () => -500);
      leapt ||= whale.leap !== null;
      const advance = whale.swimPhase - from;
      if (previous !== undefined) expect(Math.abs(advance - previous)).toBeLessThan(0.15);
      expect(Math.abs(whale.kick.amount - amount)).toBeLessThan(0.3);
      previous = advance;
    }
    expect(leapt).toBe(true);
  });

  it('moves almost the same at different frame rates', () => {
    const slow = cruising(1.45, 7);
    const fast = cruising(1.45, 7);
    record(slow, 1, 2, 1 / 30);
    record(fast, 1, 2, 1 / 144);
    expect(Math.abs(slow.swimPhase - fast.swimPhase) * 1.45).toBeLessThan(0.3);
    expect(Math.abs(slow.speed - fast.speed)).toBeLessThan(1);
  });
});

describe('stepTailBeat', () => {
  it('kicks each whale by itself, so that others than the player can dash too', () => {
    const whales = [0, 1].map(() => ({ swimPhase: 0, kick: createKick() }));
    const beat = { shortfall: 1, tempo: 1, length: 14, usual: 2 };
    for (let i = 0; i < 30; i++) {
      stepTailBeat(whales[0], { ...beat, held: true }, 1 / 60);
      stepTailBeat(whales[1], { ...beat, held: false }, 1 / 60);
    }
    expect(whales[0].kick.amount).toBeGreaterThan(0.9);
    expect(whales[1].kick.amount).toBe(0);
    expect(whales[1].swimPhase).toBeCloseTo(1);
    expect(whales[0].swimPhase).toBeGreaterThan(5);
  });
});
