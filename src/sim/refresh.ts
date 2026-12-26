/** これだけ待つまでは、中身の到着だけでは作り直さない (秒) */
const ARRIVAL_WAIT = 0.25;

export interface Viewpoint {
  x: number;
  y: number;
  z: number;
  detail: number;
  now: number;
}

/** 中身か見る所が変わって、作り直す時かを覚えておく */
export function createRefresh(step: number) {
  let done = { version: -1, x: Infinity, y: 0, z: Infinity, detail: 1, now: -Infinity };
  return {
    stale: (version: number) => version !== done.version,
    due(version: number, at: Viewpoint, force = false) {
      const moved = Math.hypot(at.x - done.x, at.y - done.y, at.z - done.z) > step || at.detail !== done.detail;
      if (!force && !moved && (version === done.version || at.now - done.now < ARRIVAL_WAIT)) return false;
      done = { ...at, version };
      return true;
    },
  };
}
