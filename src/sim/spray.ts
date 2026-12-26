import { clamp, smoothstep } from './math';
import { hash01 } from './random';
import type { Crossing, Splash } from './waterFx';

/** 写実の水しぶきを作る、塊 1 つぶんの float の並び */
export const PUFF = { x: 0, y: 1, z: 2, radius: 3, alpha: 4, erosion: 5, spin: 6, seed: 7, ox: 8, oy: 9, oz: 10, kind: 11, vx: 12, vy: 13, vz: 14 } as const;
export const PUFF_STRIDE = 16;
/** 白い水の塊 */
export const PUFF_AIR = 0;
/** 体のまわりで泡立つ水。しぶきの塊の陰は付けない */
export const PUFF_COLLAR = -1;
export const PUFF_MIST = 1;
/** 水面の下の泡の雲 */
export const PUFF_WATER = 2;

const GRAVITY = 9.8;
/** 霧を流す風 (m/s) */
const WIND = { x: 1.3, z: 0.8 };

const random = (seed: number, index: number, channel: number) => hash01(index, (seed + 1) * 131 + channel);

/** しぶきの大きさ。height は壁の水が届く高さ (中央の柱はさらに高く上がる)、radius は根元の半径、rise は届くまでの秒数 */
export function splashShape({ size, strength, kind }: Pick<Splash, 'size' | 'strength' | 'kind'>) {
  const leaving = kind === 'exit';
  const height = size * (0.2 + 0.75 * strength) * (leaving ? 0.8 : 1);
  const radius = size * (0.2 + 0.22 * strength) * (leaving ? 0.65 : 1);
  return { height, radius, rise: Math.sqrt((2 * height) / GRAVITY) };
}

/** 砕けた水が落ちるときの加速度の半分 */
const FALL = 0.3 * GRAVITY;

/** 上る間は自由落下、頂点を過ぎたら砕けて空気抵抗が効くので、ゆっくり落ちる */
function arc(up: number, t: number) {
  const apex = up / GRAVITY;
  if (t < apex) return up * t - 0.5 * GRAVITY * t * t;
  return (up * up) / (2 * GRAVITY) - FALL * (t - apex) ** 2;
}

/** share を下げると、乱数 r の順に 1 個ずつ薄れて消える。1 以上ならどれも薄くならない */
const thinned = (share: number, r: number) => smoothstep((share * 1.15 - r) / 0.15);

/** out の at 番目から書いて、書いた後の数を返す。位置はワールド座標 */
export function writeSplashPuffs(out: Float32Array, at: number, splash: Splash, age: number, share = 1): number {
  if (splash.kind === 'drip') return at;
  const { size, strength, seed, yaw } = splash;
  const { height, radius, rise } = splashShape(splash);
  const leaving = splash.kind === 'exit';
  const forward = { x: Math.cos(yaw), z: Math.sin(yaw) };
  const capacity = Math.floor(out.length / PUFF_STRIDE);
  let count = at;

  /** along と across は体の向きとその横。中心からのずれ (o*) は陰影に使う */
  function put(i: number, along: number, across: number, y: number, r: number, alpha: number, erosion: number, kind: number, vAlong = 0, vAcross = 0, vy = 0) {
    alpha *= thinned(share, random(seed, i, 13));
    if (count >= capacity || alpha <= 0.004) return;
    const x = forward.x * along - forward.z * across;
    const z = forward.z * along + forward.x * across;
    const o = count++ * PUFF_STRIDE;
    out[o + PUFF.x] = splash.x + x;
    out[o + PUFF.y] = y;
    out[o + PUFF.z] = splash.z + z;
    out[o + PUFF.radius] = r;
    out[o + PUFF.alpha] = alpha;
    out[o + PUFF.erosion] = clamp(erosion, 0, 1);
    out[o + PUFF.spin] = random(seed, i, 10) * Math.PI * 2 + (random(seed, i, 11) - 0.5) * age;
    out[o + PUFF.seed] = random(seed, i, 12);
    out[o + PUFF.ox] = clamp(x / (radius * 1.6), -1, 1);
    out[o + PUFF.oy] = clamp((y / height) * 1.6 - 0.5, -1, 1);
    out[o + PUFF.oz] = clamp(z / (radius * 1.6), -1, 1);
    out[o + PUFF.kind] = kind;
    out[o + PUFF.vx] = forward.x * vAlong - forward.z * vAcross;
    out[o + PUFF.vy] = vy;
    out[o + PUFF.vz] = forward.z * vAlong + forward.x * vAcross;
  }
  /** 同じ役の塊を n 個。番号は役ごとに分けて、役の間で乱数が重ならないようにする */
  function each(base: number, n: number, body: (i: number, h: (channel: number) => number, turn: number) => void) {
    for (let k = 0; k < n; k++) {
      const i = base + k;
      if (thinned(share, random(seed, i, 13)) === 0) continue;
      // 黄金角で並べると、何個で打ち切っても周りに偏らない
      const turn = k * 2.39996 + seed + (random(seed, i, 0) - 0.5) * 0.9;
      body(i, (channel) => random(seed, i, channel), turn);
    }
  }
  const power = 0.45 + 0.55 * strength;
  /** 速さ up で打ち上げた塊の、いまの高さ、水に落ちて消える割合、上下の速さ */
  const thrown = (up: number, l: number, r: number) => {
    const y = arc(up, l);
    // 頂点を過ぎた後の落ちる速さは arc の傾き
    const vy = l * GRAVITY < up ? up - GRAVITY * l : -2 * FALL * (l - up / GRAVITY);
    return { y, vy, shown: smoothstep(l / 0.08) * smoothstep(y / (r * 0.8) + 0.9) };
  };
  /** 王冠の高さは向きごとに違えて、同じ高さのドーム形にしない */
  const jet = (turn: number) => 0.45 + 0.75 * random(seed, Math.floor((turn % (Math.PI * 2)) * 1.6), 40);

  // 外へ広がりながら立ち上がる壁
  each(0, 170, (i, h, turn) => {
    const l = age - h(1) * 0.22 * rise;
    if (l <= 0) return;
    const out_ = radius * (leaving ? 0.3 + 0.5 * h(2) : 0.45 + 1.1 * h(2)) / rise;
    const drag = 1.5 / rise;
    const travel = radius * (0.2 + 0.45 * h(3)) + (out_ * (1 - Math.exp(-drag * l))) / drag;
    const up = Math.sqrt(2 * GRAVITY * height * Math.min(1, (0.08 + 0.75 * h(4) ** 1.4) * jet(turn)));
    const r = size * (0.012 + 0.046 * h(5) ** 2) * power * (1 + (1.1 * l) / rise);
    const { y, vy, shown } = thrown(up, l, r);
    // 高く飛んだ塊は、ばらけて丸い玉に見えないように早く薄くする
    const loose = 1 - 0.5 * smoothstep((y / height - 0.45) / 0.45);
    const alpha = 0.95 * shown * loose * (1 - smoothstep((l / rise - 1.2) / 1.2));
    const speed = out_ * Math.exp(-drag * l);
    put(i, Math.cos(turn) * travel * 1.35, Math.sin(turn) * travel * 0.85, Math.max(y, r * 0.15), r, alpha, l / (2.4 * rise) + (0.3 * Math.max(0, y)) / height, PUFF_AIR,
      Math.cos(turn) * speed * 1.35, Math.sin(turn) * speed * 0.85, vy);
  });
  // 抜けていく体に引き上げられる水。体の向きへ傾いて上がる
  if (leaving) {
    each(600, 60, (i, h) => {
      const l = age - 0.25 * h(1) * rise;
      if (l <= 0) return;
      const up = Math.sqrt(2 * GRAVITY * height * (0.2 + 0.8 * h(4)));
      // 後から持ち上がる水ほど、体の通った先から落ち始める
      const along = size * (-0.1 + 0.5 * h(1)) + size * 0.22 * h(2) * (1 - Math.exp(-l / rise)) * 2;
      const across = size * 0.09 * (h(3) - 0.5) * (1 + (2 * l) / rise);
      const r = size * (0.014 + 0.03 * h(5) * (1 - h(4) * 0.6)) * power * (1 + (0.8 * l) / rise);
      const { y, vy, shown } = thrown(up, l, r);
      const alpha = 0.95 * shown * (1 - smoothstep((l / rise - 1) / 1.1));
      put(i, along, across, Math.max(y, r * 0.15), r, alpha, (0.8 * l) / rise, PUFF_AIR, size * 0.22 * (1 - l / (2 * rise)), 0, vy);
    });
  }
  // 遅れて中央に立つ柱
  each(200, leaving ? 16 : 100, (i, h, turn) => {
    const l = age - rise * (leaving ? 0.1 : 0.3 + 0.45 * h(1));
    if (l <= 0) return;
    const reach = h(4);
    const up = Math.sqrt(2 * GRAVITY * height * (0.15 + (leaving ? 0.85 : 1.4) * reach));
    const travel = radius * 0.13 * Math.sqrt(h(2)) * (1 + l / rise);
    const r = size * (0.014 + 0.028 * (1 - reach) + 0.008 * h(5)) * power * (1 + (0.7 * l) / rise);
    const { y, vy, shown } = thrown(up, l, r);
    // 落ち始めた柱の先は、離れた塊に分かれて見えないように薄くする
    const loose = 1 - 0.6 * smoothstep((l / rise - 1.1) / 0.8) * smoothstep((y / height - 0.6) / 0.4);
    const alpha = 0.95 * shown * loose * (1 - smoothstep((l / rise - 1.5) / 1.1));
    put(i, Math.cos(turn) * travel, Math.sin(turn) * travel, Math.max(y, r * 0.15), r, alpha, l / (2.6 * rise), PUFF_AIR, 0, 0, vy);
  });
  // 根元を厚くする、低く這う白波
  each(300, 40, (i, h, turn) => {
    const l = age - h(1) * 0.15;
    if (l <= 0) return;
    const spread = 1 - Math.exp((-1.2 * l) / rise);
    const travel = radius * (0.3 + (0.3 + 1.2 * h(2)) * spread);
    const r = size * (0.035 + 0.03 * h(5)) * power * (1 + spread);
    const alpha = 0.9 * smoothstep(l / 0.1) * (1 - smoothstep((l - rise) / (1.6 * rise)));
    const y = r * 0.35 + height * 0.08 * h(3) * Math.sin(Math.PI * clamp(l / (1.5 * rise), 0, 1));
    put(i, Math.cos(turn) * travel * 1.4, Math.sin(turn) * travel * 0.9, y, r, alpha, l / (3 * rise), PUFF_AIR);
  });
  // 後に残って風に流れる霧
  each(400, 18, (i, h, turn) => {
    const l = age - rise * (0.35 + 0.5 * h(1));
    if (l <= 0) return;
    const travel = radius * (0.3 + 0.9 * h(2)) * (1 + 0.25 * Math.sqrt(l));
    const r = size * (0.09 + 0.08 * h(5)) * power * (1 + 0.45 * Math.sqrt(l));
    const y = height * (0.12 + 0.5 * h(3)) * Math.exp(-l * 0.12) + r * 0.2;
    const alpha = 0.3 * smoothstep(l / rise) * (1 - smoothstep((age - 2.5) / 3.4));
    put(i, Math.cos(turn) * travel + WIND.x * l * forward.x + WIND.z * l * forward.z, Math.sin(turn) * travel + WIND.z * l * forward.x - WIND.x * l * forward.z, y, r, alpha, 0.2 + l / 9, PUFF_MIST);
  });
  // 水面の下の泡の雲
  each(500, leaving ? 14 : 44, (i, h, turn) => {
    const sink = smoothstep(age / 0.5);
    const depth = size * (leaving ? 0.12 : 0.35) * power * (0.15 + 0.85 * h(2));
    const travel = radius * (0.1 + 0.55 * h(3)) * (1 + 0.35 * age);
    const r = size * (0.025 + 0.05 * h(5)) * power * (1 + 0.2 * age);
    const y = Math.min(-depth * sink + (0.3 + 0.7 * h(4)) * age, -r * 0.6);
    const alpha = 0.85 * (1 - smoothstep((age - 0.8 - h(1)) / 3));
    put(i, Math.cos(turn) * travel, Math.sin(turn) * travel * 0.8, y, r, alpha, 0.15 + age / 5, PUFF_WATER);
  });
  return count;
}

/** 体が水面を切っている所で泡立つ水。time は動かし続けるための秒 */
export function writeCollarPuffs(out: Float32Array, at: number, c: Crossing, time: number, share: number): number {
  const capacity = Math.floor(out.length / PUFF_STRIDE);
  const forward = { x: Math.cos(c.yaw), z: Math.sin(c.yaw) };
  let count = at;
  for (let i = 0; i < 96 && count < capacity; i++) {
    const h = (channel: number) => random(c.id + 7, i, channel);
    const phase = (time * (0.8 + 0.7 * h(1)) + h(2)) % 1;
    const a = i * 2.39996;
    const along = Math.cos(a) * (c.long * (0.9 + 0.2 * h(7)) + phase * c.wide * 0.5);
    const across = Math.sin(a) * (c.wide * (0.85 + 0.3 * h(8)) + phase * c.wide * 0.6);
    const r = c.wide * (0.08 + 0.16 * h(3)) * (0.7 + phase * 0.6);
    const lift = Math.sin(Math.PI * phase) * c.wide * c.churn * (0.1 + 0.6 * h(4) ** 2);
    const alpha = 0.7 * c.opacity * (0.3 + 0.7 * c.churn) * Math.sin(Math.PI * phase) * thinned(share, h(13));
    if (alpha <= 0.004) continue;
    const o = count++ * PUFF_STRIDE;
    out[o + PUFF.x] = c.x + forward.x * along - forward.z * across;
    out[o + PUFF.y] = r * 0.15 + lift;
    out[o + PUFF.z] = c.z + forward.z * along + forward.x * across;
    out[o + PUFF.radius] = r;
    out[o + PUFF.alpha] = alpha;
    out[o + PUFF.erosion] = 0.25 + 0.5 * phase;
    out[o + PUFF.spin] = h(5) * Math.PI * 2;
    out[o + PUFF.seed] = h(6);
    out[o + PUFF.ox] = (out[o + PUFF.x] - c.x) / (c.long * 2 + 1);
    out[o + PUFF.oy] = -0.2;
    out[o + PUFF.oz] = (out[o + PUFF.z] - c.z) / (c.long * 2 + 1);
    out[o + PUFF.kind] = PUFF_COLLAR;
    out[o + PUFF.vx] = out[o + PUFF.vy] = out[o + PUFF.vz] = 0;
  }
  return count;
}

/** 重ね塗りの順。遠い塊から描く。scratch は毎フレーム使い回すための、塊の上限ぶんの配列 */
export function farthestFirst(
  puffs: Float32Array,
  count: number,
  eye: { x: number; y: number; z: number },
  scratch = { distance: new Float32Array(count), order: new Uint16Array(count) },
) {
  const { distance } = scratch;
  const order = scratch.order.subarray(0, count);
  for (let i = 0; i < count; i++) {
    const o = i * PUFF_STRIDE;
    distance[i] = (puffs[o + PUFF.x] - eye.x) ** 2 + (puffs[o + PUFF.y] - eye.y) ** 2 + (puffs[o + PUFF.z] - eye.z) ** 2;
    order[i] = i;
  }
  return order.sort((a, b) => distance[b]! - distance[a]!);
}
