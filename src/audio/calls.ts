/*
 * 鳴き声の特徴は次の資料による。ゲームで長く聞けるように、長さと音量は抑えている。
 * シロナガス (A: 約15Hz のパルス音で約90Hz の倍音が強い、B: 約20→16Hz で第3倍音が強い、D: 90→25Hz の下降)
 *   https://pmc.ncbi.nlm.nih.gov/articles/PMC8975115/ https://www.cetus.ucsd.edu/docs/publications/OlesonAB2007.pdf
 * ザトウ (unit → phrase → theme → song の階層。唸り、上下に滑る声、パルス音) https://homepages.inf.ed.ac.uk/rbf/WHALES/background.html
 * マッコウ (3〜40 回の広帯域クリックからなるコーダ。1+1+3 や 5R など)
 *   https://pmc.ncbi.nlm.nih.gov/articles/PMC11076547 https://pmc.ncbi.nlm.nih.gov/articles/PMC4929901
 * シャチ (0.5〜数kHz の呼び声、高い成分を重ねる二声、笛) https://pmc.ncbi.nlm.nih.gov/articles/PMC7392277/
 * イッカク (笛は 300Hz〜48kHz で約1秒、クリックは毎秒 2〜500 回) https://dosits.org/galleries/audio-gallery/marine-mammals/toothed-whales/narwhal
 */
import { between, pick, seeded, type Random } from './random';
import { score, type ClickTrain, type Contour, type Score, type Tone } from './score';

export const SPECIES = ['blue', 'humpback', 'sperm', 'orca', 'narwhal'] as const;
export type Species = (typeof SPECIES)[number];
export const CALL_KINDS = ['call', 'reply', 'song'] as const;
export type CallKind = (typeof CALL_KINDS)[number];

interface Voice {
  pitch: number;
  tempo: number;
}

/** 個体ごとの声の高さと速さ。seed が同じなら同じ個体 */
function individual(seed: number): Voice {
  const next = seeded(seed, 17);
  return { pitch: between(next, 0.93, 1.08), tempo: between(next, 0.9, 1.12) };
}

const scale = (contour: Contour, factor: number): Contour => contour.map(([at, hz]) => [at, hz * factor]);

const BLUE_A: Tone['partials'] = [[1, 0.15], [3, 0.6], [6, 1], [9, 0.55], [12, 0.45], [15, 0.35], [18, 0.3], [24, 0.2]];
const BLUE_B: Tone['partials'] = [[1, 0.2], [3, 1], [6, 0.55], [9, 0.3], [12, 0.3], [15, 0.2], [18, 0.2], [24, 0.12]];
const BLUE_D: Tone['partials'] = [[1, 1], [2, 0.8], [3, 0.6], [4, 0.45], [6, 0.25], [8, 0.12]];

function blue(kind: CallKind, voice: Voice, next: Random): Score {
  const down = (from: number, to: number, start: number, duration: number, gain: number): Tone => ({
    start,
    duration: duration * voice.tempo,
    gain,
    attack: 0.35,
    release: 0.6,
    contour: scale([[0, from], [0.35, from * 0.72], [1, to]], voice.pitch * between(next, 0.96, 1.04)),
    partials: BLUE_D,
  });
  if (kind === 'call') return score({ tones: [down(92, 36, 0, between(next, 2.2, 3), 0.45)] });
  if (kind === 'reply') return score({ tones: [down(68, 34, 0, between(next, 1.4, 2), 0.36)] });
  const f = voice.pitch * between(next, 0.98, 1.02);
  const a: Tone = {
    start: 0,
    duration: 9 * voice.tempo,
    gain: 0.45,
    attack: 1.5,
    release: 1.5,
    contour: scale([[0, 16.5], [1, 16]], f),
    partials: BLUE_A,
    am: { rate: between(next, 1.2, 1.6), depth: 0.5 },
  };
  const b: Tone = {
    start: a.duration + between(next, 2, 3),
    duration: 11 * voice.tempo,
    gain: 0.5,
    attack: 2,
    release: 2.5,
    contour: scale([[0, 17.2], [0.45, 16.8], [0.6, 15.9], [1, 15.6]], f),
    partials: BLUE_B,
  };
  return score({ tones: [a, b] });
}

type Unit = 'moan' | 'cry' | 'grunt' | 'squeak';

const UNITS: Record<Unit, { hz: [number, number]; seconds: [number, number]; gain: number }> = {
  moan: { hz: [120, 300], seconds: [1.6, 3], gain: 0.4 },
  cry: { hz: [380, 640], seconds: [0.9, 1.7], gain: 0.28 },
  grunt: { hz: [85, 160], seconds: [0.25, 0.5], gain: 0.4 },
  squeak: { hz: [950, 1350], seconds: [0.3, 0.7], gain: 0.16 },
};

const THEMES: Unit[][] = [
  ['moan', 'moan', 'grunt', 'grunt', 'cry'],
  ['cry', 'grunt', 'cry', 'moan'],
  ['squeak', 'squeak', 'moan', 'cry', 'squeak'],
];
const REPEATS = 2;

/** variation は何回目の歌か。回を重ねるごとに少しずつ形が変わる */
function humpbackUnit(unit: Unit, voice: Voice, next: Random, variation: number): Omit<Tone, 'start'> {
  const drift = (amount: number) => {
    const phase = between(next, 0, 2 * Math.PI);
    return Math.exp(amount * (Math.sin(phase + variation * 0.04) - Math.sin(phase)));
  };
  const { hz, seconds, gain } = UNITS[unit];
  const base = between(next, ...hz) * voice.pitch * drift(0.5);
  const glide = between(next, 1.35, 2) ** (next() < 0.6 ? 1 : -1);
  const bend = drift(0.4);
  const duration = between(next, ...seconds) * voice.tempo * drift(0.3);
  const shape: Contour =
    unit === 'moan'
      ? [[0, base * 0.9], [0.3, base], [0.75, base * 1.08 * bend], [1, base * 0.82]]
      : unit === 'cry'
        ? [[0, base], [0.55, base * glide * bend], [1, base * glide * 0.9]]
        : unit === 'squeak'
          ? [[0, base], [0.5, base * 1.25 * bend], [1, base * 1.05]]
          : [[0, base], [1, base * 0.75 * bend]];
  return {
    duration,
    gain,
    attack: Math.min(0.25, duration * 0.25),
    release: Math.min(0.5, duration * 0.35),
    contour: shape,
    partials:
      unit === 'squeak' ? [[1, 1], [2, 0.12]] : [[1, 1], [2, 0.55], [3, 0.4], [4, 0.2], [5, 0.12], [7, 0.06]],
    am: unit === 'grunt' ? { rate: 28 * voice.pitch, depth: 0.7 } : undefined,
    vibrato: unit === 'moan' || unit === 'cry' ? { rate: between(next, 4, 7), depth: base * 0.012 } : undefined,
    filter: { type: 'lowpass', contour: scale(shape, 4.5), q: 2.5 },
  };
}

function humpback(kind: CallKind, seed: number, voice: Voice, variation: number): Score {
  const unit = (name: Unit, ...path: number[]) =>
    humpbackUnit(name, voice, seeded(seed, ...path), variation);
  const tones: Tone[] = [];
  let time = 0;
  const add = (tone: Omit<Tone, 'start'>, gap: number) => {
    tones.push({ ...tone, start: time });
    time += tone.duration + gap;
  };
  if (kind === 'call') {
    add(unit(pick(seeded(seed, 1), ['moan', 'cry']), 2), 0);
  } else if (kind === 'reply') {
    add(unit('cry', 3), 0.3);
    add(unit('moan', 4), 0);
  } else {
    THEMES.forEach((phrase, theme) => {
      for (let repeat = 0; repeat < REPEATS; repeat++) {
        phrase.forEach((name, i) => {
          // 同じ unit は主題の中で同じ形にして、歌の中の繰り返しを聞き取れるようにする
          const shape = phrase.indexOf(name);
          add(unit(name, theme, shape), i + 1 < phrase.length ? 0.35 : 1.6);
        });
      }
    });
  }
  return score({ tones });
}

/** 先頭から末尾までを 1 とした、クリックの位置 */
const CODAS: number[][] = [
  [0, 0.37, 0.74, 0.87, 1],
  [0, 0.25, 0.5, 0.75, 1],
  [0, 0.33, 0.66, 1],
  [0, 0.22, 0.44, 1],
  [0, 0.5, 0.67, 0.83, 1],
  [0, 0.14, 0.28, 0.42, 0.56, 0.7, 0.85, 1],
];

function coda(rhythm: number[], start: number, seed: number, voice: Voice, next: Random): ClickTrain {
  const length = between(next, 0.9, 1.5) * voice.tempo;
  const times = rhythm.map((at, i) => at * length + (i ? between(next, -0.012, 0.012) : 0));
  const body = seeded(seed, 23);
  return {
    start,
    duration: times.at(-1)! + 0.08,
    times,
    frequency: between(body, 2400, 4200) * voice.pitch,
    decay: 0.0022,
    pulses: 4,
    // パルスの間隔は頭の大きさで決まるので、個体ごとに固定する
    pulseInterval: between(body, 0.0035, 0.0065),
    noise: 0.65,
    gain: 0.45,
  };
}

function sperm(kind: CallKind, seed: number, voice: Voice, next: Random): Score {
  const rhythm = pick(seeded(seed, 29), CODAS);
  if (kind !== 'song') return score({ clicks: [coda(rhythm, 0, seed, voice, next)] });
  const clicks: ClickTrain[] = [];
  let time = 0;
  for (let i = 0; i < 5; i++) {
    clicks.push(coda(i < 3 ? rhythm : pick(next, CODAS), time, seed, voice, next));
    time += clicks[i].duration + between(next, 1.2, 2.8);
  }
  return score({ clicks });
}

const ORCA_CALLS: Contour[] = [
  [[0, 620], [0.18, 640], [0.24, 1150], [0.75, 1250], [1, 700]],
  [[0, 1100], [0.4, 1500], [0.55, 850], [0.6, 820], [1, 900]],
  [[0, 700], [0.3, 980], [0.36, 1600], [0.7, 1500], [0.76, 800], [1, 620]],
  [[0, 1400], [0.2, 900], [0.8, 950], [1, 1700]],
];

function orcaCall(start: number, type: number, voice: Voice, next: Random): Tone[] {
  const duration = between(next, 0.7, 1.4) * voice.tempo;
  const contour = scale(ORCA_CALLS[type], voice.pitch * between(next, 0.97, 1.03));
  const low: Tone = {
    start,
    duration,
    gain: 0.22,
    attack: 0.06,
    release: 0.18,
    contour,
    partials: [[1, 0.6], [2, 0.8], [3, 1], [4, 0.6], [5, 0.35], [7, 0.2]],
    filter: { type: 'lowpass', contour: [[0, 5000], [1, 4200]], q: 0.7 },
  };
  const high: Tone = {
    start: start + duration * 0.15,
    duration: duration * 0.7,
    gain: 0.035,
    attack: 0.1,
    release: 0.15,
    contour: scale([[0, 6200], [0.5, 7400], [1, 6600]], voice.pitch),
    partials: [[1, 1]],
  };
  return [low, high];
}

function whistle(start: number, duration: number, contour: Contour, gain: number, next: Random): Tone {
  return {
    start,
    duration,
    gain,
    attack: 0.12,
    release: 0.25,
    contour,
    partials: [[1, 1], [2, 0.08]],
    vibrato: { rate: between(next, 5, 9), depth: contour[0][1] * 0.02 },
  };
}

function orca(kind: CallKind, seed: number, voice: Voice, next: Random): Score {
  const type = Math.floor(seeded(seed, 31)() * ORCA_CALLS.length);
  if (kind !== 'song') return score({ tones: orcaCall(0, type, voice, next) });
  const tones: Tone[] = [];
  let time = 0;
  for (let i = 0; i < 4; i++) {
    const call = orcaCall(time, i === 2 ? (type + 1) % ORCA_CALLS.length : type, voice, next);
    tones.push(...call);
    time += call[0].duration + between(next, 0.5, 1.3);
  }
  const rise = scale([[0, 4800], [0.3, 7600], [0.6, 6100], [1, 8200]], voice.pitch);
  tones.push(whistle(time, between(next, 1.2, 2), rise, 0.07, next));
  return score({ tones });
}

function narwhalWhistle(start: number, voice: Voice, next: Random): Tone {
  const base = between(next, 2600, 4200) * voice.pitch;
  const turn = between(next, 1.25, 1.7);
  const shape: Contour = [[0, base], [0.45, base * turn], [0.75, base * turn * 0.92], [1, base * between(next, 0.9, 1.5)]];
  return whistle(start, between(next, 0.7, 1.4) * voice.tempo, shape, 0.15, next);
}

/** 間隔が from から to へ縮むクリックの列 */
function clickRun(start: number, count: number, from: number, to: number, voice: Voice): ClickTrain {
  const times = [0];
  for (let i = 1; i < count; i++) times.push(times[i - 1] + from * (to / from) ** ((i - 1) / (count - 2)));
  return {
    start,
    duration: times.at(-1)! + 0.05,
    times,
    frequency: 6500 * voice.pitch,
    decay: 0.0009,
    pulses: 1,
    pulseInterval: 0,
    noise: 0.5,
    gain: 0.22,
  };
}

function narwhal(kind: CallKind, voice: Voice, next: Random): Score {
  if (kind === 'call') return score({ tones: [narwhalWhistle(0, voice, next)] });
  if (kind === 'reply') {
    const tone = narwhalWhistle(0, voice, next);
    return score({ tones: [tone], clicks: [clickRun(tone.duration + 0.2, 8, 0.11, 0.07, voice)] });
  }
  const run = clickRun(0, 70, 0.24 * voice.tempo, 0.012, voice);
  const tones: Tone[] = [];
  let time = run.duration + 0.6;
  for (let i = 0; i < 3; i++) {
    tones.push(narwhalWhistle(time, voice, next));
    time += tones[i].duration + between(next, 0.4, 1.2);
  }
  return score({ tones, clicks: [run] });
}

export function whaleCall(species: Species, kind: CallKind, seed: number, variation = 0): Score {
  const voice = individual(seed);
  const next = seeded(seed, CALL_KINDS.indexOf(kind), variation);
  switch (species) {
    case 'blue':
      return blue(kind, voice, next);
    case 'humpback':
      return humpback(kind, seed, voice, variation);
    case 'sperm':
      return sperm(kind, seed, voice, next);
    case 'orca':
      return orca(kind, seed, voice, next);
    case 'narwhal':
      return narwhal(kind, voice, next);
  }
}
