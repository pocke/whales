import type { Vec3 } from '../sim/flight';
import { clamp } from '../sim/math';

export interface Listener {
  /** 原点の移動を含む絶対座標 (world.origin を足した値) */
  position: Vec3;
  /** WhaleState と同じ向き。0 で +x、増えると +z 側 */
  yaw: number;
}

export interface Spatial {
  gain: number;
  /** ローパスの周波数 */
  cutoff: number;
  /** -1 が左、1 が右 */
  pan: number;
  /** 残響へ送る量 */
  reverb: number;
}

const REFERENCE = 40;
const ROLLOFF = 0.6;

export function spatialize(listener: Listener, source: Vec3): Spatial {
  const dx = source.x - listener.position.x;
  const dy = source.y - listener.position.y;
  const dz = source.z - listener.position.z;
  const distance = Math.hypot(dx, dy, dz);
  const horizontal = Math.hypot(dx, dz) || 1;
  const cos = Math.cos(listener.yaw);
  const sin = Math.sin(listener.yaw);
  const forward = (dx * cos + dz * sin) / horizontal;
  const right = (dz * cos - dx * sin) / horizontal;
  // 真上や真下の音源は左右に振らない
  const spread = clamp(Math.hypot(dx, dz) / REFERENCE, 0, 1);
  const behind = clamp(-forward, 0, 1) * spread;
  const gain = REFERENCE / (REFERENCE + ROLLOFF * Math.max(0, distance - REFERENCE));
  return {
    gain,
    cutoff: clamp(16000 * Math.exp(-distance / 700) * (1 - 0.5 * behind), 600, 16000),
    pan: right * 0.85 * spread,
    reverb: clamp(0.12 + distance / 1200, 0, 0.85),
  };
}
