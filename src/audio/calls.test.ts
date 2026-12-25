import { describe, expect, it } from 'vitest';
import { CALL_KINDS, SPECIES, whaleCall } from './calls';
import type { Score, Tone } from './score';

const lowest = (tone: Tone) => Math.min(...tone.contour.map(([, hz]) => hz));
const highest = (tone: Tone) => Math.max(...tone.contour.map(([, hz]) => hz));
const strongestPartial = (tone: Tone) => tone.partials.reduce((a, b) => (b[1] > a[1] ? b : a))[0];
const events = (score: Score) => [...score.tones, ...score.noises, ...score.clicks];

describe('whaleCall', () => {
  it('is determined by the seed, and individuals differ', () => {
    for (const species of SPECIES) {
      for (const kind of CALL_KINDS) {
        expect(whaleCall(species, kind, 1)).toEqual(whaleCall(species, kind, 1));
        expect(whaleCall(species, kind, 1)).not.toEqual(whaleCall(species, kind, 2));
      }
    }
  });

  it('keeps every event inside the duration with fades at both ends', () => {
    for (const species of SPECIES) {
      for (const kind of CALL_KINDS) {
        const score = whaleCall(species, kind, 3);
        expect(events(score).length).toBeGreaterThan(0);
        for (const event of events(score)) {
          expect(event.start).toBeGreaterThanOrEqual(0);
          expect(event.start + event.duration).toBeLessThanOrEqual(score.duration + 1e-9);
          if (!('times' in event)) {
            expect(event.attack).toBeGreaterThanOrEqual(0.005);
            expect(event.release).toBeGreaterThanOrEqual(0.005);
            expect(event.attack + event.release).toBeLessThanOrEqual(event.duration);
          }
        }
      }
    }
  });

  it('gives the blue whale a low fundamental with stronger upper partials', () => {
    const [a, b] = whaleCall('blue', 'song', 1).tones;
    for (const tone of [a, b]) {
      expect(highest(tone)).toBeLessThan(22);
      expect(strongestPartial(tone) * lowest(tone)).toBeGreaterThan(40);
      expect(Math.max(...tone.partials.map(([n]) => n)) * lowest(tone)).toBeGreaterThan(200);
    }
    const [d] = whaleCall('blue', 'call', 1).tones;
    expect(d.contour[0][1]).toBeGreaterThan(d.contour.at(-1)![1] * 1.8);
  });

  it('builds the humpback song from repeated themes which drift from song to song', () => {
    const song = (variation: number) => whaleCall('humpback', 'song', 4, variation);
    const tones = song(0).tones;
    expect(song(0).duration).toBeGreaterThan(40);
    expect(Math.min(...tones.map(lowest))).toBeLessThan(200);
    expect(Math.max(...tones.map(highest))).toBeGreaterThan(800);
    expect(tones.some((t) => highest(t) > lowest(t) * 1.4)).toBe(true);
    const difference = (x: Score, y: Score) =>
      x.tones.reduce((sum, t, i) => sum + Math.abs(Math.log(t.contour[0][1] / y.tones[i].contour[0][1])), 0);
    expect(difference(song(0), song(1))).toBeGreaterThan(0);
    expect(difference(song(0), song(8))).toBeGreaterThan(difference(song(0), song(1)) * 3);
  });

  it('gives the sperm whale codas of multi-pulse clicks', () => {
    for (let seed = 0; seed < 8; seed++) {
      const score = whaleCall('sperm', 'call', seed);
      expect(score.tones).toEqual([]);
      const [coda] = score.clicks;
      expect(coda.times.length).toBeGreaterThanOrEqual(4);
      expect(coda.times.length).toBeLessThanOrEqual(8);
      expect(coda.pulses).toBeGreaterThan(1);
    }
    expect(whaleCall('sperm', 'reply', 2).clicks[0].times.length).toBe(
      whaleCall('sperm', 'call', 2).clicks[0].times.length,
    );
  });

  it('gives the orca high calls and whistles', () => {
    const tones = whaleCall('orca', 'song', 1).tones;
    expect(Math.min(...tones.map(lowest))).toBeGreaterThan(400);
    expect(Math.max(...tones.map(highest))).toBeGreaterThan(4000);
  });

  it('gives the narwhal whistles and accelerating clicks', () => {
    const score = whaleCall('narwhal', 'song', 1);
    expect(Math.max(...score.tones.map(highest))).toBeGreaterThan(3000);
    const [train] = score.clicks;
    const gaps = train.times.slice(1).map((t, i) => t - train.times[i]);
    expect(gaps.at(-1)).toBeLessThan(gaps[0] / 5);
  });
});
