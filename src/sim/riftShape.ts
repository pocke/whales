/** 裂け目の形。半幅と半高を 1 とした平面上の座標 */
export type RiftPoint = readonly [number, number];

const POINTS = 72;

function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 低く飛んでいるときの裂け目は地面のすぐ上に開く。高さによらず、半高より下へはほとんど伸ばさない */
const squash = (y: number) => (y < -1 ? -1 + (y + 1) * 0.15 : y);

/** 下へ伸びるはずだった長さは、地面に沿うように side の向きへ回す。点ごとに向きを決めると、真下でひびが左右に飛ぶ */
const bend = (x: number, y: number, side: number): RiftPoint => [x + side * (squash(y) - y), squash(y)];

const polar = (angle: number, radius: number): RiftPoint => [Math.cos(angle) * radius, Math.sin(angle) * radius];

/** 反時計回りのぎざぎざの輪郭。どこも半径 0.75 より内側には入らない */
export function riftOutline(seed: number): RiftPoint[] {
  const next = random(seed);
  const spacing = (2 * Math.PI) / POINTS;
  const phase = next() * 2 * Math.PI;
  return Array.from({ length: POINTS }, (_, i) => {
    const angle = i * spacing + (next() - 0.5) * spacing * 0.7;
    const swell = 0.07 * Math.sin(3 * angle + phase) + 0.04 * Math.sin(7 * angle - phase);
    // 内向きと外向きを交互にして、破れた縁の歯を作る
    const tooth = (i % 2 === 0 ? 1 : -1) * (0.02 + 0.07 * next() ** 2);
    const shard = next() < 0.08 ? 0.1 : 0;
    const [x, y] = polar(angle, 0.96 + swell + tooth + shard);
    return [x, squash(y)];
  });
}

/** 輪郭から外へ走るひび。先頭が輪郭の点になる幹と、幹の途中から分かれる枝がある */
export function riftCracks(seed: number, outline: readonly RiftPoint[]): RiftPoint[][] {
  const next = random(seed + 1);
  const cracks: RiftPoint[][] = [];
  const walk = (from: RiftPoint, heading: number, length: number, segments: number) => {
    const points = [from];
    let [x, y] = from;
    const side = x < 0 ? -1 : 1;
    for (let i = 0; i < segments; i++) {
      const angle = heading + (next() - 0.5) * 1.1;
      x += (Math.cos(angle) * length) / segments;
      y += (Math.sin(angle) * length) / segments;
      points.push(bend(x, y, side));
    }
    return points;
  };
  const step = outline.length / 14;
  for (let i = 0; i < 14; i++) {
    const [x, y] = outline[Math.floor((i + next() * 0.8) * step)];
    const out = Math.atan2(y, x);
    const trunk = walk([x, y], out, 0.2 + 0.55 * next() ** 1.5, 4);
    // 曲がりが重なって内へ戻る幹は、まっすぐ外へ伸ばし直す
    const [endX, endY] = trunk[trunk.length - 1];
    if (Math.hypot(endX, endY) <= Math.hypot(x, y) + 0.1) {
      const [farX, farY] = polar(out, Math.hypot(x, y) + 0.5);
      trunk.splice(1, 4, bend(farX, farY, x < 0 ? -1 : 1));
    }
    cracks.push(trunk);
    if (next() < 0.6 && trunk.length > 2) cracks.push(walk(trunk[2], out + (next() < 0.5 ? -0.9 : 0.9), 0.1 + 0.15 * next(), 2));
  }
  return cracks;
}
