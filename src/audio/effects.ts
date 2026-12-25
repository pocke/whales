import type { Species } from './calls';
import { between, seeded, type Random } from './random';
import { score, type Noise, type Score, type Tone } from './score';

export const EFFECTS = ['riftOpen', 'riftPass', 'blow', 'dive', 'breach', 'whoosh', 'button'] as const;
export type EffectName = (typeof EFFECTS)[number];

const BLOW_SECONDS: Record<Species, number> = { blue: 2.4, humpback: 1.6, sperm: 1.4, orca: 1, narwhal: 0.7 };

const chime = (start: number, hz: number, duration: number, gain: number): Tone => ({
  start,
  duration,
  gain,
  attack: Math.min(0.4, duration * 0.3),
  release: duration * 0.6,
  contour: [[0, hz], [1, hz * 1.006]],
  partials: [[1, 1], [2, 0.15], [3, 0.05]],
  vibrato: { rate: 5, depth: hz * 0.004 },
});

/** 雑音が水に落ちる音: 広い帯域が一気に立って、高い音から消えていく */
const splash = (start: number, duration: number, gain: number, from: number, to: number): Noise => ({
  start,
  duration,
  gain,
  attack: 0.04,
  release: duration * 0.85,
  filter: { type: 'lowpass', contour: [[0, from], [1, to]], q: 0.5 },
});

/** 短く音程が上がる泡の音 */
function bubbles(next: Random, start: number, count: number, spread: number): Tone[] {
  return Array.from({ length: count }, () => {
    const hz = between(next, 280, 900);
    return {
      start: start + between(next, 0, spread),
      duration: between(next, 0.05, 0.12),
      gain: between(next, 0.03, 0.09),
      attack: 0.008,
      release: 0.03,
      contour: [[0, hz], [1, hz * 1.7]],
      partials: [[1, 1]],
    };
  });
}

export function effectScore(name: EffectName, seed: number, species: Species = 'humpback'): Score {
  const next = seeded(seed, EFFECTS.indexOf(name));
  const vary = () => between(next, 0.9, 1.1);
  switch (name) {
    case 'riftOpen':
      return score({
        tones: [293.7, 440, 659.3, 987.8].map((hz, i) => chime(i * 0.22, hz, 2.8 - i * 0.2, 0.11)),
        noises: [
          {
            start: 0,
            duration: 2.6,
            gain: 0.12,
            attack: 1,
            release: 1.4,
            filter: { type: 'bandpass', contour: [[0, 300], [0.6, 2600], [1, 3600]], q: 2 },
          },
        ],
      });
    case 'riftPass':
      return score({
        tones: [587.3, 880, 1174.7].map((hz, i) => chime(0.15 + i * 0.09, hz, 1.8, 0.08)),
        noises: [
          {
            start: 0,
            duration: 1.6,
            gain: 0.3,
            attack: 0.5,
            release: 0.9,
            filter: { type: 'bandpass', contour: [[0, 250], [0.45, 1800], [1, 350]], q: 1.2 },
          },
        ],
      });
    case 'blow': {
      const seconds = BLOW_SECONDS[species] * vary();
      const hz = (species === 'blue' || species === 'sperm' ? 700 : 1100) * vary();
      return score({
        noises: [
          {
            start: 0,
            duration: seconds,
            gain: 0.48,
            attack: 0.09,
            release: seconds * 0.8,
            filter: { type: 'bandpass', contour: [[0, hz * 0.8], [0.15, hz * 1.4], [1, hz * 0.7]], q: 0.9 },
          },
          {
            start: 0.02,
            duration: seconds * 0.7,
            gain: 0.05,
            attack: 0.08,
            release: seconds * 0.55,
            filter: { type: 'highpass', contour: [[0, 2800], [1, 3600]], q: 0.5 },
          },
        ],
      });
    }
    case 'dive':
      return score({
        tones: [
          {
            start: 0,
            duration: 0.7,
            gain: 0.3,
            attack: 0.03,
            release: 0.5,
            contour: [[0, 110 * vary()], [1, 45]],
            partials: [[1, 1], [2, 0.4], [3, 0.2]],
          },
          ...bubbles(next, 0.5, 9, 1),
        ],
        noises: [splash(0, 1.8, 0.4, 4500 * vary(), 260)],
      });
    case 'breach':
      return score({
        tones: bubbles(next, 0.3, 5, 0.6),
        noises: [
          splash(0, 1.3, 0.32, 1400, 5000 * vary()),
          {
            start: 0.35,
            duration: 2 * vary(),
            gain: 0.09,
            attack: 0.3,
            release: 1.4,
            filter: { type: 'highpass', contour: [[0, 2200], [1, 4200]], q: 0.5 },
          },
        ],
      });
    case 'whoosh':
      return score({
        noises: [
          {
            start: 0,
            duration: 1.1 * vary(),
            gain: 0.42,
            attack: 0.35,
            release: 0.6,
            filter: { type: 'bandpass', contour: [[0, 220], [0.4, 900 * vary()], [1, 260]], q: 1.4 },
          },
        ],
      });
    case 'button':
      return score({
        tones: [
          {
            start: 0,
            duration: 0.16,
            gain: 0.12,
            attack: 0.012,
            release: 0.12,
            contour: [[0, 620], [0.5, 830], [1, 840]],
            partials: [[1, 1], [2, 0.08]],
          },
        ],
      });
  }
}

