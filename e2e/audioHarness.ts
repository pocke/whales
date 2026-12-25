// audio.spec.ts がブラウザに読み込んで使う。OfflineAudioContext で書き出して調べる
import { createAudio, type AudioState, type GameAudio } from '../src/audio/audio';
import { whaleCall, type CallKind, type Species } from '../src/audio/calls';
import { effectScore, type EffectName } from '../src/audio/effects';
import type { Score } from '../src/audio/score';
import { createSynth } from '../src/audio/synth';

const RATE = 44100;

export type Sound =
  | { type: 'call'; species: Species; kind: CallKind }
  | { type: 'effect'; name: EffectName };

const scoreOf = (sound: Sound): Score =>
  sound.type === 'call' ? whaleCall(sound.species, sound.kind, 1) : effectScore(sound.name, 1);

const state: AudioState = {
  speed: 14,
  altitude: 100,
  cloud: 0,
  underwater: false,
  hour: 12,
  listener: { position: { x: 0, y: 100, z: 0 }, yaw: 0 },
};

function mix(buffer: AudioBuffer) {
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(buffer.numberOfChannels - 1);
  return left.map((x, i) => (x + right[i]) / 2);
}

const peakOf = (samples: Float32Array, from = 0, to = samples.length) => {
  let peak = 0;
  for (let i = Math.max(0, from); i < Math.min(to, samples.length); i++) peak = Math.max(peak, Math.abs(samples[i]));
  return peak;
};

const rmsOf = (samples: Float32Array) => Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length);

/** スピーカーへ出るまでの全部を通して書き出す */
async function renderThrough(seconds: number, use: (audio: GameAudio, context: OfflineAudioContext) => void) {
  const context = new OfflineAudioContext(2, Math.ceil(seconds * RATE), RATE);
  const audio = createAudio({ createContext: () => context, musicSeed: 3 });
  audio.unlock();
  use(audio, context);
  const buffer = await context.startRendering();
  return { audio, buffer };
}

/** フレームごとの update を、書き出しを止めながら再現する */
function drive(audio: GameAudio, context: OfflineAudioContext, seconds: number, step: number, each: (time: number) => AudioState) {
  audio.update(each(0));
  for (let time = step; time < seconds; time += step) {
    void context.suspend(time).then(() => {
      audio.update(each(time));
      void context.resume();
    });
  }
}

function fft(real: Float64Array, imaginary: Float64Array) {
  const n = real.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [real[i], real[j]] = [real[j], real[i]];
      [imaginary[i], imaginary[j]] = [imaginary[j], imaginary[i]];
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const angle = (-2 * Math.PI) / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < size / 2; k++) {
        const cos = Math.cos(angle * k);
        const sin = Math.sin(angle * k);
        const a = start + k;
        const b = a + size / 2;
        const re = real[b] * cos - imaginary[b] * sin;
        const im = real[b] * sin + imaginary[b] * cos;
        real[b] = real[a] - re;
        imaginary[b] = imaginary[a] - im;
        real[a] += re;
        imaginary[a] += im;
      }
    }
  }
}

function frames(samples: Float32Array, size: number, hop: number) {
  const result: Float64Array[] = [];
  for (let from = 0; from + size <= samples.length; from += hop) {
    const real = new Float64Array(size);
    const imaginary = new Float64Array(size);
    for (let i = 0; i < size; i++) real[i] = samples[from + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
    fft(real, imaginary);
    result.push(real.slice(0, size / 2).map((re, i) => re * re + imaginary[i] * imaginary[i]));
  }
  return result;
}

const BANDS = [0, 40, 150, 400, 1000, 2000, 4000, 8000, 22050];

/** 帯域ごとのエネルギーの割合 */
function bandShares(samples: Float32Array) {
  const size = 4096;
  const sums = BANDS.slice(1).map(() => 0);
  for (const power of frames(samples, size, size / 2)) {
    power.forEach((p, i) => {
      const hz = (i * RATE) / size;
      const band = BANDS.findIndex((edge, b) => b > 0 && hz < edge) - 1;
      if (band >= 0) sums[band] += p;
    });
  }
  const total = sums.reduce((a, b) => a + b);
  return sums.map((s) => s / total);
}

/** 対数の周波数軸のスペクトログラム */
function spectrogram(samples: Float32Array, title: string, top = 12000, bottom = 30) {
  const size = 4096;
  const width = 1100;
  const height = 420;
  const hop = Math.max(128, Math.floor((samples.length - size) / (width - 1)));
  const columns = frames(samples, size, hop);
  const canvas = document.createElement('canvas');
  canvas.width = width + 60;
  canvas.height = height + 40;
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#000';
  context.fillRect(0, 0, canvas.width, canvas.height);
  const max = Math.max(...columns.map((c) => c.reduce((a, b) => Math.max(a, b), 0)));
  for (let x = 0; x < width; x++) {
    const column = columns[Math.floor((x / width) * columns.length)];
    for (let y = 0; y < height; y++) {
      const hz = bottom * (top / bottom) ** (1 - y / height);
      const bin = (hz * size) / RATE;
      const low = column[Math.floor(bin)];
      const power = low + (column[Math.ceil(bin)] - low) * (bin % 1);
      const level = Math.max(0, 1 + (10 * Math.log10(power / max + 1e-12)) / 70);
      context.fillStyle = `hsl(${270 - level * 220} 90% ${level * 62}%)`;
      context.fillRect(60 + x, y, 1, 1);
    }
  }
  context.fillStyle = '#fff';
  context.font = '12px sans-serif';
  for (const hz of [30, 100, 200, 500, 1000, 2000, 5000, 10000]) {
    const y = height * (1 - Math.log(hz / bottom) / Math.log(top / bottom));
    context.fillText(`${hz}`, 8, y + 4);
    context.fillRect(52, y, 8, 1);
  }
  context.fillText(`${title}  (${(samples.length / RATE).toFixed(1)}s, 70dB)`, 70, height + 26);
  return canvas.toDataURL('image/png');
}

/** 効果や残響を通さない音。始まりと終わりの段差を調べる */
export async function renderDry(sound: Sound) {
  const score = scoreOf(sound);
  const context = new OfflineAudioContext(1, Math.ceil((score.duration + 0.3) * RATE), RATE);
  const synth = createSynth(context);
  synth.play(score, context.destination, 0.1);
  const samples = (await context.startRendering()).getChannelData(0);
  const at = (seconds: number) => Math.round(seconds * RATE);
  return {
    duration: score.duration,
    peak: peakOf(samples),
    rms: rmsOf(samples.subarray(at(0.1), at(0.1 + score.duration))),
    before: peakOf(samples, 0, at(0.1)),
    start: peakOf(samples, at(0.1), at(0.1005)),
    end: peakOf(samples, at(0.1 + score.duration - 0.0005), at(0.1 + score.duration + 0.0005)),
    after: peakOf(samples, at(0.1 + score.duration + 0.05)),
  };
}

export async function renderSound(sound: Sound, image: boolean) {
  const { duration } = scoreOf(sound);
  const { buffer } = await renderThrough(duration + 4, (audio) => {
    if (sound.type === 'call') audio.playCall(sound.species, sound.kind, { seed: 1 });
    else audio.playEffect(sound.name, { seed: 1 });
  });
  const samples = mix(buffer);
  const title = sound.type === 'call' ? `${sound.species} ${sound.kind}` : sound.name;
  return {
    peak: peakOf(samples),
    rms: rmsOf(samples.subarray(0, Math.round(duration * RATE))),
    last: peakOf(samples, samples.length - RATE / 10),
    shares: bandShares(samples),
    image: image ? spectrogram(samples, title) : undefined,
  };
}

/** 環境音と音楽だけを、条件を変えながら書き出す */
export async function renderBed(seconds: number, change: Partial<AudioState>, image?: string, musicOnly = false) {
  const { buffer } = await renderThrough(seconds, (audio, context) => {
    if (musicOnly) audio.setVolumes({ ambience: 0 });
    else audio.setVolumes({ music: 0 });
    drive(audio, context, seconds, 0.25, () => ({ ...state, ...change }));
  });
  const samples = mix(buffer);
  const settled = samples.subarray(samples.length / 4);
  return {
    peak: peakOf(samples),
    rms: rmsOf(settled),
    shares: bandShares(settled),
    image: image ? spectrogram(samples, image) : undefined,
  };
}

/** 上限を超える数の大きな音を同時に鳴らす */
export async function renderCrowd() {
  let voices = 0;
  let accepted = 0;
  const { buffer } = await renderThrough(8, (audio, context) => {
    audio.setVolumes({ master: 1, music: 1, ambience: 1, voices: 1 });
    for (let i = 0; i < 30; i++) {
      if (audio.playCall('blue', 'song', { seed: i })) accepted++;
      audio.playCall('humpback', 'call', { seed: i });
      audio.playEffect('dive', { seed: i });
      audio.playEffect('riftPass', { seed: i });
    }
    voices = audio.stats().voices;
    drive(audio, context, 8, 0.25, () => ({ ...state, speed: 28, altitude: 10 }));
  });
  return { voices, accepted, peak: peakOf(mix(buffer)) };
}

/** 長く鳴らし続けて、残っているノードの数を追う */
export async function renderLong(seconds: number) {
  const counts: { voices: number; nodes: number }[] = [];
  const context = new OfflineAudioContext(1, seconds * 8000, 8000);
  const audio = createAudio({ createContext: () => context, musicSeed: 3 });
  audio.unlock();
  let next = 0;
  drive(audio, context, seconds, 0.5, (time) => {
    if (time >= next) {
      next += 3;
      audio.playCall('sperm', 'call', { seed: time, position: { x: 50, y: 100, z: 0 } });
      audio.playCall('orca', 'call', { seed: time, position: { x: 300, y: 100, z: 9 } });
      audio.playEffect('blow', { seed: time })?.stop();
      audio.playEffect('whoosh', { seed: time });
    }
    counts.push(audio.stats());
    return { ...state, hour: (time / 10) % 24 };
  });
  await context.startRendering();
  return counts;
}

/** 1 つの音を、条件を変えながら書き出して左右の大きさを測る */
export async function renderControl(sound: Sound, control: 'plain' | 'muted' | 'muffled' | 'right' | 'movedLeft') {
  const { buffer } = await renderThrough(6, (audio, context) => {
    if (control === 'muted') audio.setMuted(true);
    if (control === 'muffled') audio.setMuffled(true);
    const position = control === 'right' || control === 'movedLeft' ? { x: 0, y: 100, z: 200 } : undefined;
    // update を呼ぶと環境音と音楽が始まるので、効果音を測るときは呼ばない
    if (sound.type === 'call') {
      audio.setVolumes({ music: 0, ambience: 0 });
      audio.update(state);
    }
    const handle =
      sound.type === 'call'
        ? audio.playCall(sound.species, sound.kind, { seed: 1, position })
        : audio.playEffect(sound.name, { seed: 1, position });
    if (control === 'movedLeft') {
      handle?.setPosition({ x: 0, y: 100, z: -200 });
      // update は間隔を空けないと何もしないので、聞き手の時刻が進んでから呼ぶ
      void context.suspend(0.1).then(() => {
        audio.update(state);
        void context.resume();
      });
    }
  });
  // 音量の変化は短い時定数でかかるので、鳴き声は落ち着いた後を測る
  const settled = (channel: number) => rmsOf(buffer.getChannelData(channel).subarray(sound.type === 'call' ? RATE / 2 : 0));
  return { left: settled(0), right: settled(1) };
}

/** 遠くの声で上限まで埋めてから、近くの声を鳴らす */
export async function renderEviction() {
  let far = 0;
  let near = false;
  let voices = 0;
  await renderThrough(1, (audio) => {
    for (let i = 0; i < 8; i++) {
      if (audio.playCall('orca', 'call', { seed: i, position: { x: 900, y: 100, z: 0 } })) far++;
    }
    near = audio.playCall('orca', 'call', { seed: 9, position: { x: 20, y: 100, z: 0 } }) !== null;
    voices = audio.stats().voices;
  });
  return { far, near, voices };
}

/** まだ始まっていない音源が残る長い歌を、途中で止める */
export async function renderStoppedSong() {
  const context = new OfflineAudioContext(1, 8000 * 3, 8000);
  const audio = createAudio({ createContext: () => context, musicSeed: 3 });
  audio.unlock();
  const handle = audio.playCall('humpback', 'song', { seed: 1 });
  const before = audio.stats();
  void context.suspend(1).then(() => {
    handle?.stop();
    void context.resume();
  });
  await context.startRendering();
  // onended は書き出しが終わった後に届くことがある
  await new Promise((resolve) => setTimeout(resolve, 100));
  return { before, after: audio.stats() };
}

/** 鳴っている途中で止めたときに、波形が飛ばないか */
export async function renderStopped() {
  const context = new OfflineAudioContext(1, RATE * 2, RATE);
  const synth = createSynth(context);
  const voice = synth.play(whaleCall('humpback', 'call', 1), context.destination, 0);
  void context.suspend(0.6).then(() => {
    voice.stop();
    void context.resume();
  });
  const samples = (await context.startRendering()).getChannelData(0);
  const step = (from: number, to: number) => {
    let max = 0;
    for (let i = Math.round(from * RATE) + 1; i < to * RATE; i++) max = Math.max(max, Math.abs(samples[i] - samples[i - 1]));
    return max;
  };
  return {
    playing: step(0.3, 0.6),
    stopping: step(0.6, 0.8),
    after: peakOf(samples, RATE * 0.8),
    nodes: synth.nodes(),
  };
}
