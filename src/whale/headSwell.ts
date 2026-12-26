/** 絵本の頭でっかちの形。位置は体の中心から鼻先へ向かう体長比 */
export const HEAD_SWELL = { amount: 0.24, rise: [-0.05, 0.26], tip: [0.38, 0.5], ease: 0.5 } as const;

/** u の位置の太さの倍率。whale.ts の頂点シェーダーと同じ式 */
export function headSwell(u: number): number {
  const step = ([from, to]: readonly [number, number]) => {
    const t = Math.min(Math.max((u - from) / (to - from), 0), 1);
    return t * t * (3 - 2 * t);
  };
  return 1 + HEAD_SWELL.amount * step(HEAD_SWELL.rise) * (1 - HEAD_SWELL.ease * step(HEAD_SWELL.tip));
}
