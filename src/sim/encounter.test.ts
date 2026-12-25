import { describe, expect, it } from 'vitest';
import { createHerd, createSurroundings, stepHerd } from './herd';

const DT = 1 / 10;
const MINUTES = 30;

/** 高さの変え方。引数は秒、戻り値は上下の速さ (m/s) */
const PATTERNS = {
  cruising: () => 0,
  'climbing, cruising, sinking': (t: number) => [8, 0, 0, -8, 0, 0][Math.floor(t / 100) % 6],
  'climbing and sinking by turns': (t: number) => (Math.floor(t / 200) % 2 ? -8 : 8),
};

/** 300 m 以内にクジラがいない時間の最長 (秒) */
function longestLonely(seed: number, turn: number, vertical: (t: number) => number) {
  const herd = createHerd(seed);
  const around = createSurroundings(14);
  const { player, view } = around;
  let last = 0;
  let longest = 0;
  for (let i = 0; i < (MINUTES * 60) / DT; i++) {
    const time = i * DT;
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
  return Math.max(longest, MINUTES * 60 - last);
}

describe('encounters', () => {
  it.each(Object.entries(PATTERNS))('come every few minutes while %s', { timeout: 120_000 }, (_, vertical) => {
    const gaps = Array.from({ length: 10 }, (_, i) => longestLonely(i + 1, [0, 0.004, 0.02][i % 3], vertical));
    expect(Math.max(...gaps)).toBeLessThan(390);
  });
});
