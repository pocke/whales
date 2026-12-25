import { between, pick, seeded } from './random';
import { score, type Score, type Tone } from './score';

export type Period = 'night' | 'morning' | 'day' | 'evening';

const HOURS: [number, Period][] = [
  [0, 'night'],
  [6, 'morning'],
  [12, 'day'],
  [18, 'evening'],
  [24, 'night'],
];

export function periodWeights(hour: number): Record<Period, number> {
  const h = ((hour % 24) + 24) % 24;
  const i = Math.floor(h / 6);
  const t = (h - HOURS[i][0]) / 6;
  const weights = { night: 0, morning: 0, day: 0, evening: 0 };
  weights[HOURS[i][1]] += 1 - t;
  weights[HOURS[i + 1][1]] += t;
  return weights;
}

interface Mode {
  /** 2 組を交互に使うので、同じ和音は続かない */
  chords: [number[][], number[][]];
  melody: number[];
  voice: 'bell' | 'breath';
}

// どの時間帯も D を中心にして、移り変わりで調が跳ばないようにする。値は MIDI ノート番号
const MODES: Record<Period, Mode> = {
  morning: {
    chords: [
      [[50, 57, 66, 73], [52, 59, 68, 71]],
      [[55, 62, 66, 73], [57, 64, 69, 73], [49, 56, 64, 71]],
    ],
    melody: [74, 76, 78, 80, 81, 85, 86],
    voice: 'bell',
  },
  day: {
    chords: [
      [[50, 57, 64, 66], [55, 62, 69, 71]],
      [[47, 54, 62, 69], [57, 62, 64, 71], [52, 59, 62, 69]],
    ],
    melody: [74, 76, 78, 81, 83, 86],
    voice: 'breath',
  },
  evening: {
    chords: [
      [[50, 57, 60, 66], [43, 55, 59, 66]],
      [[48, 55, 64, 71], [45, 57, 61, 64], [52, 59, 62, 67]],
    ],
    melody: [69, 71, 74, 76, 78, 81],
    voice: 'breath',
  },
  night: {
    chords: [
      [[47, 54, 61, 62], [43, 50, 59, 66]],
      [[40, 52, 59, 67], [45, 52, 59, 64], [42, 54, 57, 64]],
    ],
    melody: [71, 73, 74, 78, 81, 83],
    voice: 'bell',
  },
};

export interface Note {
  /** 区間の頭からの秒数 */
  time: number;
  duration: number;
  midi: number;
  velocity: number;
  voice: 'pad' | 'bell' | 'breath';
}

export interface MusicSegment {
  /** 次の区間が始まるまでの秒数。和音の余韻はこれより長く残る */
  duration: number;
  chord: number[];
  notes: Note[];
}

function periodAt(hour: number, r: number): Period {
  const weights = periodWeights(hour);
  let sum = 0;
  for (const [period, weight] of Object.entries(weights) as [Period, number][]) {
    sum += weight;
    if (r < sum) return period;
  }
  return 'night';
}

const PAD_TAIL = 8;
const MIN_GAP = 1.5;

export function musicSegment(seed: number, index: number, hour: number): MusicSegment {
  const next = seeded(seed, index);
  const mode = MODES[periodAt(hour, next())];
  const duration = between(next, 16, 26);
  const chord = pick(next, mode.chords[index % 2]);
  const notes: Note[] = chord.map((midi, i) => ({
    time: i * between(next, 0.2, 1.2),
    duration: duration + PAD_TAIL - i,
    midi,
    velocity: between(next, 0.6, 0.9) * (i === 0 ? 1 : 0.8),
    voice: 'pad',
  }));

  const count = next() < 0.25 ? 0 : 1 + Math.floor(next() * next() * 5);
  let step = Math.floor(next() * mode.melody.length);
  let time = between(next, 2, 8);
  for (let i = 0; i < count && time < duration - 2; i++) {
    notes.push({
      time,
      duration: between(next, 2.5, 5),
      midi: mode.melody[step],
      velocity: between(next, 0.35, 0.7),
      voice: mode.voice,
    });
    time += between(next, MIN_GAP, 4.5);
    step = Math.min(mode.melody.length - 1, Math.max(0, step + pick(next, [-2, -1, -1, 1, 1, 2, 3])));
  }
  return { duration, chord, notes };
}

export function musicBrightness(hour: number) {
  const w = periodWeights(hour);
  return w.night * 700 + w.morning * 1700 + w.day * 2000 + w.evening * 1200;
}

const frequency = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/** 1 音の設計図。pad はわずかにずらした 2 本を重ねる。同じ音量だと一定の周期で脈打つので差をつける */
export function noteScore({ midi, duration, velocity, voice }: Note, brightness: number): Score {
  const hz = frequency(midi);
  const tone = (ratio: number, gain: number, attack: number, release: number, partials: Tone['partials']): Tone => ({
    start: 0,
    duration,
    gain: gain * velocity,
    attack,
    release,
    contour: [[0, hz * ratio]],
    partials,
  });
  if (voice === 'pad') {
    const filter: Tone['filter'] = { type: 'lowpass', contour: [[0, brightness]], q: 0.4 };
    const partials: Tone['partials'] = [[1, 1], [2, 0.3], [3, 0.14], [4, 0.06], [5, 0.03]];
    return score({
      tones: [
        [0.9993, 0.06],
        [1.0011, 0.026],
      ].map(([ratio, gain]) => ({ ...tone(ratio, gain, 6, PAD_TAIL - 1, partials), filter })),
    });
  }
  if (voice === 'bell') {
    return score({ tones: [tone(1, 0.09, 0.04, duration - 0.1, [[1, 1], [3, 0.08], [4, 0.03]])] });
  }
  return score({ tones: [{ ...tone(1, 0.075, 1.1, duration * 0.55, [[1, 1], [2, 0.1]]), vibrato: { rate: 4.5, depth: hz * 0.004 } }] });
}
