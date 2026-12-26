import { seeded } from './random';
import type { ClickTrain } from './score';

const ONSET = 0.0004;
/** 再生の開始と最初のクリックが重ならないように空ける */
const LEAD = 0.001;

export function clickSamples(train: ClickTrain, sampleRate: number, seed: number): Float32Array<ArrayBuffer> {
  const samples = new Float32Array(Math.ceil(train.duration * sampleRate));
  const next = seeded(seed);
  const length = Math.ceil(train.decay * 6 * sampleRate);
  // 雑音を除けば、どのクリックも同じ形
  const tone = new Float64Array(length);
  const hiss = new Float64Array(length);
  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    // 立ち上がりと打ち切りに段差を作らない
    const envelope = Math.min(1, t / ONSET, (length - i) / (length / 4)) * Math.exp(-t / train.decay);
    tone[i] = envelope * (1 - train.noise) * Math.sin(2 * Math.PI * train.frequency * t);
    hiss[i] = envelope * train.noise;
  }
  let peak = 0;
  for (const time of train.times) {
    for (let pulse = 0; pulse < train.pulses; pulse++) {
      const from = Math.round((LEAD + time + pulse * train.pulseInterval) * sampleRate);
      const end = Math.min(length, samples.length - 1 - from);
      let low = 0;
      const amplitude = 0.55 ** pulse;
      for (let i = 0; i < end; i++) {
        low += 0.45 * (next() * 2 - 1 - low);
        samples[from + i] += amplitude * (tone[i]! + hiss[i]! * low);
        const height = Math.abs(samples[from + i]!);
        if (height > peak) peak = height;
      }
    }
  }
  if (peak > 0) for (let i = 0, k = train.gain / peak; i < samples.length; i++) samples[i] = samples[i]! * k;
  return samples;
}
