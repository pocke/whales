import { seeded } from './random';

/** 雑音を指数で減衰させて残響の応答を作る。後ろほど高い音を落とす */
export function impulseResponse(sampleRate: number, seconds: number, seed: number) {
  const length = Math.round(sampleRate * seconds);
  return [0, 1].map((channel) => {
    const next = seeded(seed, channel);
    const samples = new Float32Array(length);
    let low = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      const smoothing = 0.6 * (1 - t) + 0.08;
      low += smoothing * (next() * 2 - 1 - low);
      // 頭の 30ms を立ち上げて、原音と分かれた響きにする
      samples[i] = low * Math.exp(-6.9 * t) * Math.min(1, i / (sampleRate * 0.03)) * Math.min(1, (1 - t) * 8);
    }
    return samples;
  }) as [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>];
}
