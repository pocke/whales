import type { Vec } from '../shape';

/** 顔まわりの位置。s は吻端を 0 とする前後の位置、y と z は体長比 */
export interface Features {
  eye: [s: number, y: number];
  /** 口の線の折れ点。吻端から口角へ並べる。模様の関数に渡すので 5 点 */
  mouth: [s: number, y: number][];
  blowhole: { s: number; z: number; direction: Vec };
}
