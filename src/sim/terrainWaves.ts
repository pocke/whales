/** 海の模様と波が繰り返す距離。原点の移動量 (1024) の倍数 */
export const PATTERN_PERIOD = 8192;

/** 波数は PATTERN_PERIOD の中の山の数なので整数 */
export const WAVES = [
  { kx: 89, kz: 31, amplitude: 0.28, speed: 0.9 },
  { kx: -41, kz: 72, amplitude: 0.2, speed: 0.75 },
  { kx: 27, kz: -138, amplitude: 0.12, speed: 1.4 },
] as const;

/** length は波長 (m)、toward は波の進む向き (度) */
const swell = (length: number, toward: number, amplitude: number) => {
  const count = PATTERN_PERIOD / length;
  const kx = -Math.round(count * Math.cos((toward * Math.PI) / 180));
  const kz = -Math.round(count * Math.sin((toward * Math.PI) / 180));
  return { kx, kz, amplitude, speed: Math.sqrt((9.8 * 2 * Math.PI * Math.hypot(kx, kz)) / PATTERN_PERIOD) };
};

/** 写実の海だけに重ねる、短いうねり。向きをばらして、波の山がまっすぐな縞にならないようにする */
export const SWELLS = [
  swell(38, 52, 0.13),
  swell(31, 101, 0.09),
  swell(26, 78, 0.075),
  swell(23, 12, 0.07),
  swell(19, 34, 0.06),
  swell(17, -8, 0.05),
  swell(14, 112, 0.04),
] as const;

let swellGain = 0;

/** 描いている海に合わせて、うねりの高さの倍率を決める。写実でない画風は 0 */
export const setSwell = (gain: number) => (swellGain = gain);
export const currentSwell = () => swellGain;

const amplitudes = (waves: typeof WAVES | typeof SWELLS) => waves.reduce((sum, wave) => sum + wave.amplitude, 0);
/** 海面から一番高い波の山 (谷) までの高さに、少しの余裕を足したもの */
export const crestHeight = () => amplitudes(WAVES) + 0.05 + swellGain * amplitudes(SWELLS);

/** 天気で決まる、写実の海の荒れ方。晴れが 1 */
export const swellFor = ({ overcast, rain, fog }: { overcast: number; rain: number; fog: number }) =>
  Math.min(1.8, Math.max(0.4, 1 + 0.3 * overcast + 0.55 * rain - 0.45 * fog));

/** 時刻 time のときの各波の位相。GPU の float の精度で足りるように、CPU で 2π に折り返す */
export const wavePhase = (speed: number, time: number) => (speed * time) % (Math.PI * 2);

/**
 * origin からの相対座標で波を読むときに足す位相。
 * phase = dot(相対座標, k) / PATTERN_PERIOD の回転 + これ、で海面と同じ波になる
 */
export function lensPhase(wave: { kx: number; kz: number; speed: number }, time: number, origin: { x: number; z: number }) {
  const turns = (wave.kx * (origin.x % PATTERN_PERIOD) + wave.kz * (origin.z % PATTERN_PERIOD)) / PATTERN_PERIOD;
  return ((turns % 1) * Math.PI * 2 + wavePhase(wave.speed, time)) % (Math.PI * 2);
}

/** 海面 (0m) からの波の高さ。x, z はワールド座標。GPU の式は render/sea.ts */
export function waveHeight(x: number, z: number, time: number) {
  const sum = (waves: typeof WAVES | typeof SWELLS) => {
    let height = 0;
    for (const { kx, kz, amplitude, speed } of waves) {
      const turns = (kx * (x % PATTERN_PERIOD) + kz * (z % PATTERN_PERIOD)) / PATTERN_PERIOD;
      height += amplitude * Math.sin((turns % 1) * Math.PI * 2 + wavePhase(speed, time));
    }
    return height;
  };
  return sum(WAVES) + (swellGain > 0 ? swellGain * sum(SWELLS) : 0);
}
