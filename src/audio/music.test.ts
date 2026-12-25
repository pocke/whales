import { describe, expect, it } from 'vitest';
import { musicSegment, periodWeights } from './music';

const segments = (seed: number, hour: number, count = 40) =>
  Array.from({ length: count }, (_, i) => musicSegment(seed, i, hour));

describe('periodWeights', () => {
  it('sums to 1 and changes gradually, including across midnight', () => {
    let previous = periodWeights(0);
    for (let hour = 0.1; hour <= 24.001; hour += 0.1) {
      const weights = periodWeights(hour);
      expect(Object.values(weights).reduce((a, b) => a + b)).toBeCloseTo(1);
      for (const key of Object.keys(weights) as (keyof typeof weights)[]) {
        expect(Math.abs(weights[key] - previous[key])).toBeLessThan(0.05);
      }
      previous = weights;
    }
    expect(periodWeights(6).morning).toBe(1);
    expect(periodWeights(12).day).toBe(1);
    expect(periodWeights(18).evening).toBe(1);
    expect(periodWeights(24).night).toBe(1);
  });
});

describe('musicSegment', () => {
  it('is determined by the seed, the index and the hour', () => {
    expect(segments(7, 12)).toEqual(segments(7, 12));
    expect(segments(7, 12)).not.toEqual(segments(8, 12));
    expect(segments(7, 12)).not.toEqual(segments(7, 0));
  });

  it('never holds the same chord twice in a row', () => {
    for (const hour of [6, 9, 12, 15, 18, 21, 0]) {
      const chords = segments(1, hour, 100).map((s) => s.chord.join());
      chords.slice(1).forEach((chord, i) => expect(chord).not.toBe(chords[i]));
    }
  });

  it('leaves room: long segments, few melody notes, some without any', () => {
    const melody = segments(3, 12).map((s) => s.notes.filter((n) => n.voice !== 'pad'));
    for (const s of segments(3, 12)) expect(s.duration).toBeGreaterThanOrEqual(16);
    expect(Math.max(...melody.map((notes) => notes.length))).toBeLessThanOrEqual(5);
    expect(melody.some((notes) => notes.length === 0)).toBe(true);
    expect(melody.some((notes) => notes.length >= 2)).toBe(true);
    for (const notes of melody) {
      notes.slice(1).forEach((n, i) => expect(n.time - notes[i].time).toBeGreaterThanOrEqual(1.5));
    }
  });

  it('does not repeat melodies', () => {
    const melodies = segments(5, 12, 60)
      .map((s) => s.notes.filter((n) => n.voice !== 'pad'))
      .filter((notes) => notes.length >= 2)
      .map((notes) => JSON.stringify(notes));
    expect(new Set(melodies).size).toBe(melodies.length);
  });
});
