/** 写実の海の細かい波を焼くタイルの一辺 (m)。PATTERN_PERIOD を割り切る */
export const WAVE_TILE = 64;
export const WIND = { x: 0.5, z: Math.sqrt(3) / 2 };

/** 海面の傾きの二乗平均平方根。風速 5 m/s 前後の実測 (平均二乗傾斜 約 0.03) に近い値 */
const STEEPNESS = 0.14;

const fraction = (n: number) => {
  const value = Math.sin(n * 12.9898) * 43758.5453;
  return value - Math.floor(value);
};

/** タイルにちょうど収まる波の組。kx, ky はタイルの中の山の数、slope は傾きの振幅 */
export function waveSpectrum(count: number) {
  const wind = Math.atan2(WIND.z, WIND.x);
  const waves = Array.from({ length: count }, (_, i) => {
    // 波数は対数で等間隔にして、長い波から短い波まで同じ本数にする
    const k = 4 * 12 ** ((i + 0.5) / count);
    const off = (fraction(i + 1) + fraction(i + 101) - 1) * 1.4;
    const kx = Math.round(k * Math.cos(wind + off));
    const ky = Math.round(k * Math.sin(wind + off));
    return {
      kx,
      ky,
      slope: 0.25 + Math.cos(off) ** 2,
      omega: Math.sqrt((9.8 * 2 * Math.PI * Math.hypot(kx, ky)) / WAVE_TILE),
      phase: fraction(i + 201) * Math.PI * 2,
    };
  });
  const scale = STEEPNESS / Math.sqrt(waves.reduce((sum, wave) => sum + wave.slope ** 2 / 2, 0));
  for (const wave of waves) wave.slope *= scale;
  return waves;
}
