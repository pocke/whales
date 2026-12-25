import { seeded } from './random';

/** 1 秒あたりの雨粒の数 */
const DROPS_PER_SECOND = 420;

/** 水面や体を叩く雨粒を並べた、繰り返して鳴らせる波形 */
export function rainSamples(seconds: number, sampleRate: number, seed: number): Float32Array<ArrayBuffer> {
  const samples = new Float32Array(Math.ceil(seconds * sampleRate));
  const next = seeded(seed);
  for (let drop = 0; drop < seconds * DROPS_PER_SECOND; drop++) {
    const from = Math.floor(next() * samples.length);
    // 大きい粒はまれにする
    const amplitude = 0.08 + 0.6 * next() ** 3;
    const decay = (0.0006 + 0.0022 * next()) * sampleRate;
    for (let i = 0; i < decay * 5; i++) {
      // 末尾を越えた分は先頭へ回して、繰り返しの継ぎ目を作らない
      samples[(from + i) % samples.length]! += amplitude * Math.exp(-i / decay) * (next() * 2 - 1);
    }
  }
  return samples.map((v) => Math.max(-1, Math.min(1, v)));
}
