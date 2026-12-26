import type { StyleId } from '../render/style';
import type { Vec3 } from './flight';

/** 水中の霧 (glsl.ts の applyWater) で、この先の物は水の色と見分けが付かない (m) */
const SIGHT = 600;
/** 近クリップ面 (2 m) の隅までの距離。写真モードで一番広く写すと、16:9 で 4.3 m、32:9 で 7.2 m */
const NEAR_REACH = 7.5;

/**
 * 絵本と水彩は深度の段差に線を引き、ローポリは遠くの斜面の明るさを霧の後に変える。
 * 音の波 (echo が強さ) は霧の後に地形を光らせる
 */
export const mayDropFarLand = (style: StyleId, echo: number) => style === 'realistic' && echo === 0;

/** (x, z) から x, z の向きに size の四角が、水中の目からは見えない */
export function lostInWater(eye: Vec3, crest: number, x: number, z: number, size: number): boolean {
  if (eye.y > -(crest + NEAR_REACH)) return false;
  const dx = Math.max(x - eye.x, 0, eye.x - x - size);
  const dz = Math.max(z - eye.z, 0, eye.z - z - size);
  return Math.hypot(dx, dz) > SIGHT;
}
