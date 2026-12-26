/** 点の周りの升目の中身を、近い方から少しずつ頼んで持っておく */
export function createCellRing<T>(size: number, radius: number, limit: number) {
  const known = new Map<string, { i: number; j: number; value: T }>();
  const waiting = new Set<string>();
  // 中心の升目からの並び。近い順
  const reach = Math.ceil(radius / size) + 1;
  const offsets: [number, number][] = [];
  for (let di = -reach; di <= reach; di++) {
    for (let dj = -reach; dj <= reach; dj++) {
      // 点は中心の升目のどこにでもあるので、升目どうしの一番近い所で測る
      if (Math.hypot(Math.max(Math.abs(di) - 1, 0), Math.max(Math.abs(dj) - 1, 0)) * size <= radius) offsets.push([di, dj]);
    }
  }
  offsets.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
  let version = 0;
  let center = '';
  /** 中心を動かすまで、頼み残しは無い */
  let full = false;

  return {
    /** 中身が変わるたびに増える */
    get version() {
      return version;
    },
    /** (x, z) の周りで、次に作り始める升目 */
    want(x: number, z: number) {
      const ci = Math.floor(x / size);
      const cj = Math.floor(z / size);
      const key = `${ci},${cj}`;
      if (key !== center) {
        center = key;
        full = false;
        for (const [name, { i, j }] of known) {
          // 行き来で作り直さないように、頼む範囲より少し外まで残す
          if (Math.hypot(i - ci, j - cj) * size <= radius + size * 2) continue;
          known.delete(name);
          version++;
        }
      }
      const next: { i: number; j: number }[] = [];
      if (full) return next;
      let missing = false;
      for (const [di, dj] of offsets) {
        const name = `${ci + di},${cj + dj}`;
        if (known.has(name)) continue;
        missing = true;
        if (waiting.has(name)) continue;
        if (waiting.size >= limit) break;
        waiting.add(name);
        next.push({ i: ci + di, j: cj + dj });
      }
      full = !missing;
      return next;
    },
    receive(i: number, j: number, value: T) {
      const name = `${i},${j}`;
      waiting.delete(name);
      known.set(name, { i, j, value });
      version++;
    },
    *cells() {
      for (const { value } of known.values()) yield value;
    },
  };
}
