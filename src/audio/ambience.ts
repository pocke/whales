import { CRUISE_SPEED, DASH_SPEED, MAX_SPEED, MIN_SPEED, type WhaleState } from '../sim/flight';
import { kickSurge } from '../sim/kick';
import { clamp, smoothstep } from '../sim/math';
import { periodWeights } from './music';

export interface Surroundings {
  speed: number;
  /** 海面からの高さ */
  altitude: number;
  /** 0 で雲の外、1 で雲の真ん中 */
  cloud: number;
  underwater: boolean;
  /** 0 以上 24 未満の時刻 */
  hour: number;
  /** 聞き手の高さで降っている雨の強さ (0〜1)。省くと降っていない */
  rain?: number;
  /** 尾を打ち下ろしている強さ (kickSurge、0〜1) */
  kick?: number;
}

/**
 * 音量や周波数を新しい値へ寄せる時定数 (秒)。kick.amount は、蹴っているかを見る値。
 * 尾を打つ間は、蹴りで変わる音だけを打ち下ろしに追いつく速さにする
 */
export const ambienceTimeConstant = (name: string, kickAmount = 0) =>
  kickAmount > 0.05 && ['windGain', 'hissGain', 'deepGain'].includes(name) ? 0.08 : 0.6;

/** 止まったクジラは速さも尾の打ちも途中で固まるので、ダッシュの音は残さない */
export const swimSound = (whale: WhaleState, swimming: boolean) =>
  swimming
    ? { speed: whale.speed, kick: kickSurge(whale, whale.tempo), kickAmount: whale.kick.amount }
    : { speed: Math.min(whale.speed, CRUISE_SPEED), kick: 0, kickAmount: 0 };

export function ambienceLevels({ speed, altitude, cloud, underwater, hour, rain = 0, kick = 0 }: Surroundings) {
  const fast = clamp((speed - MIN_SPEED) / (MAX_SPEED - MIN_SPEED), 0, 1);
  const rush = clamp((speed - MAX_SPEED) / (DASH_SPEED - MAX_SPEED), 0, 1);
  const high = clamp(altitude / 2000, 0, 1);
  const night = periodWeights(hour).night;
  const nearSea = 1 - smoothstep((altitude - 10) / 290);
  const wet = clamp(rain, 0, 1) * (underwater ? 0.15 : 1) * (1 - 0.65 * clamp(cloud, 0, 1));
  return {
    rainGain: 0.11 * wet,
    patterGain: 0.2 * wet * wet,
    windGain: underwater ? 0 : 0.05 + 0.13 * fast * fast + 0.12 * rush + 0.05 * high + 0.05 * kick,
    windFrequency: (260 + 420 * fast + 480 * rush + 260 * high) * (1 - 0.15 * night),
    hissGain: underwater ? 0 : (0.004 + 0.022 * fast * fast + 0.02 * rush + 0.012 * kick) * (1 - 0.4 * night),
    seaGain: underwater ? 0 : 0.22 * nearSea * nearSea,
    seaFrequency: (380 + 500 * nearSea) * (1 - 0.15 * night),
    surfGain: underwater ? 0 : 0.035 * nearSea ** 3,
    deepGain: underwater ? 0.2 + 0.2 * rush + 0.1 * kick : 0,
    /** 風、海、鳴き声、効果音にかけるローパスの周波数 */
    worldCutoff: underwater ? 550 : 18000 * (1400 / 18000) ** clamp(cloud, 0, 1),
  };
}
