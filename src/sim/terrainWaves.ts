/** 海の模様と波が繰り返す距離。原点の移動量 (1024) の倍数 */
export const PATTERN_PERIOD = 8192;

/** 波数は PATTERN_PERIOD の中の山の数なので整数 */
export const WAVES = [
  { kx: 89, kz: 31, amplitude: 0.28, speed: 0.9 },
  { kx: -41, kz: 72, amplitude: 0.2, speed: 0.75 },
  { kx: 27, kz: -138, amplitude: 0.12, speed: 1.4 },
] as const;

/** 時刻 time のときの各波の位相。GPU の float の精度で足りるように、CPU で 2π に折り返す */
export const wavePhase = (speed: number, time: number) => (speed * time) % (Math.PI * 2);

/** 海面 (0m) からの波の高さ。x, z はワールド座標。GPU の式は render/sea.ts */
export function waveHeight(x: number, z: number, time: number) {
  let height = 0;
  for (const { kx, kz, amplitude, speed } of WAVES) {
    const turns = (kx * (x % PATTERN_PERIOD) + kz * (z % PATTERN_PERIOD)) / PATTERN_PERIOD;
    height += amplitude * Math.sin((turns % 1) * Math.PI * 2 + wavePhase(speed, time));
  }
  return height;
}
