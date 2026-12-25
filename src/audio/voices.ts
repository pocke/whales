/** 同時に鳴る数の上限。満杯なら、いちばん小さい音より大きいときだけ入れ替える */
export function admit(active: readonly number[], loudness: number, max: number): { accept: boolean; evict?: number } {
  if (active.length < max) return { accept: true };
  const quietest = active.indexOf(Math.min(...active));
  return loudness > active[quietest] ? { accept: true, evict: quietest } : { accept: false };
}
