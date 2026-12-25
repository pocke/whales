import { seeded } from './random';
import type { ClickTrain } from './score';

const ONSET = 0.0004;
/** 再生の開始と最初のクリックが重ならないように空ける */
const LEAD = 0.001;

export function clickSamples(train: ClickTrain, sampleRate: number, seed: number): Float32Array<ArrayBuffer> {
  const samples = new Float32Array(Math.ceil(train.duration * sampleRate));
  const next = seeded(seed);
  const length = Math.ceil(train.decay * 6 * sampleRate);
  let peak = 0;
  for (const time of train.times) {
    for (let pulse = 0; pulse < train.pulses; pulse++) {
      const from = Math.round((LEAD + time + pulse * train.pulseInterval) * sampleRate);
      let low = 0;
      const amplitude = 0.55 ** pulse;
      for (let i = 0; i < length && from + i < samples.length - 1; i++) {
        const t = i / sampleRate;
        // 立ち上がりと打ち切りに段差を作らない
        const window = Math.min(1, t / ONSET, (length - i) / (length / 4));
        low += 0.45 * (next() * 2 - 1 - low);
        const wave = (1 - train.noise) * Math.sin(2 * Math.PI * train.frequency * t) + train.noise * low;
        samples[from + i] += amplitude * window * Math.exp(-t / train.decay) * wave;
        peak = Math.max(peak, Math.abs(samples[from + i]));
      }
    }
  }
  if (peak > 0) for (let i = 0; i < samples.length; i++) samples[i] *= train.gain / peak;
  return samples;
}
