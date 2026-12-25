import { expect, it } from 'vitest';
import { createHerd, createSurroundings, stepHerd, type Npc } from './herd';
import { createRandom } from './math';

const DT = 1 / 10;
const MINUTES = 30;

/** 出会いの間隔 (秒) の上限。シードごとの最長の、中央値と最大 */
const SOON = { median: 330, max: 600 };
/** 8 m/s で昇り降りされると、クジラは追いつきにくい */
const LATE = { median: 500, max: 900 };

/** 高さの変え方。speed の引数は秒、戻り値は上下の速さ (m/s) */
const PATTERNS = {
  cruising: { speed: () => 0, steadily: SOON, fidgeting: SOON },
  'climbing, cruising, sinking': {
    speed: (t: number) => [8, 0, 0, -8, 0, 0][Math.floor(t / 100) % 6],
    steadily: SOON,
    fidgeting: LATE,
  },
  'climbing and sinking by turns': {
    speed: (t: number) => (Math.floor(t / 200) % 2 ? -8 : 8),
    steadily: LATE,
    fidgeting: LATE,
  },
};

const steady = (rate: number) => () => () => rate;
/** 数秒ごとにキーを押し替える (左、直進、直進、右) */
const fidgeting = (seed: number) => {
  const random = createRandom(seed);
  let turn = 0;
  let until = 0;
  return (t: number) => {
    if (t >= until) {
      turn = [-0.6, 0, 0, 0.6][Math.floor(random() * 4)];
      until = t + 1 + random() * 8;
    }
    return turn;
  };
};

/** 30 分泳いで、出会いの間隔と、群れの動きが画面でおかしく見える度合いを測る */
function swim(seed: number, turning: (t: number) => number, vertical: (t: number) => number) {
  const herd = createHerd(seed);
  const around = createSurroundings(14);
  const { player, view } = around;
  let last = 0;
  let longest = 0;
  const before = new Map<number, { y: number; vy: number }>();
  /** 新しく現れた頭の、プレイヤーからの最短距離 */
  let appeared = Infinity;
  /** 視界内の 1500 m より近い頭の、速さに対する上下の速さの最大と、1 ティックでの変化の最大 */
  let steep = 0;
  let jolt = 0;
  const seen = (w: Npc) => {
    const { x, y, z } = w.position;
    const d = Math.hypot(x - view.x, y - view.y, z - view.z);
    return d < 1500 && ((x - view.x) * view.dx + (z - view.z) * view.dz) / d > 0.5;
  };
  for (let i = 0; i < (MINUTES * 60) / DT; i++) {
    const time = i * DT;
    const turn = turning(time);
    player.yaw += turn * DT;
    player.turn = turn;
    player.climb = vertical(time);
    player.y = Math.min(2100, Math.max(100, player.y + player.climb * DT));
    player.x += Math.cos(player.yaw) * player.speed * DT;
    player.z += Math.sin(player.yaw) * player.speed * DT;
    view.dx = Math.cos(player.yaw);
    view.dz = Math.sin(player.yaw);
    view.x = player.x - view.dx * 30;
    view.y = player.y + 8;
    view.z = player.z - view.dz * 30;
    stepHerd(herd, around, DT, () => 0);
    for (const pod of herd.pods) {
      for (const w of pod.whales) {
        const { x, y, z } = w.position;
        const previous = before.get(w.id);
        const vy = previous ? (y - previous.y) / DT : 0;
        if (!previous && i > 0) appeared = Math.min(appeared, Math.hypot(x - player.x, y - player.y, z - player.z));
        // 子は小さくて速さも遅いので、母親に合わせた上下を比で測らない
        if (previous && seen(w) && w.behavior.kind !== 'calf') {
          steep = Math.max(steep, Math.abs(vy) / w.speed);
          jolt = Math.max(jolt, Math.abs(vy - previous.vy));
        }
        before.set(w.id, { y, vy });
      }
    }
    const near = herd.pods.some((pod) =>
      pod.whales.some(
        (w) => Math.hypot(w.position.x - player.x, w.position.y - player.y, w.position.z - player.z) < 300,
      ),
    );
    if (near) {
      longest = Math.max(longest, time - last);
      last = time;
    }
  }
  return { lonely: Math.max(longest, MINUTES * 60 - last), appeared, steep, jolt };
}

/** 1 つの高さの変え方で、10 シードずつ泳いで確かめる。1 件 10 秒ほどかかるので、呼ぶ側はファイルを分けて並列に走らせる */
export function testEncounters(name: keyof typeof PATTERNS) {
  const { speed: vertical, steadily, fidgeting: atRandom } = PATTERNS[name];
  it.each([
    {
      course: 'on a steady course',
      turning: (seed: number) => steady([0, 0.004, 0.02][seed % 3])(),
      limit: steadily,
    },
    { course: 'while pressing keys at random', turning: fidgeting, limit: atRandom },
  ])(`encounters come often enough without tricks while ${name} $course`, { timeout: 120_000 }, ({ turning, limit }) => {
    const runs = Array.from({ length: 10 }, (_, i) => swim(i + 1, turning(i + 1), vertical));
    const lonely = runs.map((r) => r.lonely).sort((a, b) => a - b);
    expect(lonely[lonely.length / 2]).toBeLessThan(limit.median);
    expect(lonely.at(-1)).toBeLessThan(limit.max);
    expect(Math.min(...runs.map((r) => r.appeared))).toBeGreaterThan(600);
    expect(Math.max(...runs.map((r) => r.steep))).toBeLessThan(1);
    expect(Math.max(...runs.map((r) => r.jolt))).toBeLessThan(5);
  });
}
