import { WIND } from './waveSpectrum';
import { clamp, smoothstep } from './math';
import { GIRTH, girthAt } from './passage';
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
/** 霧を流す速さの基準 (m/s)。向きは海の風にそろえる */
const DRIFT = 1.5;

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
function arc(up: number, t: number, fall: number) {
  const apex = up / GRAVITY;
  if (t < apex) return up * t - 0.5 * GRAVITY * t * t;
  return (up * up) / (2 * GRAVITY) - fall * (t - apex) ** 2;
}

/** share を下げると、乱数 r の順に 1 個ずつ薄れて消える。1 以上ならどれも薄くならない */
const thinned = (share: number, r: number) => smoothstep((share * 1.15 - r) / 0.15);

/** out の at 番目から書いて、書いた後の数を返す。位置はワールド座標 */
export function writeSplashPuffs(out: Float32Array, at: number, splash: Splash, age: number, share = 1): number {
  if (splash.kind === 'drip') return at;
  const { size, strength, seed, yaw, span, dx, dz, headFirst } = splash;
  const { height, radius, rise } = splashShape(splash);
  const leaving = splash.kind === 'exit';
  const forward = { x: Math.cos(yaw), z: Math.sin(yaw) };
  const capacity = Math.floor(out.length / PUFF_STRIDE);
  let count = at;
  /** 次に置く塊の中心。通り道の中ほどからのずれ */
  const shift = { x: 0, z: 0 };
  const girth = size * GIRTH;
  /** 先に通る端から u (0〜1) の所へ中心を移して、そこの太さを返す */
  const passing = (u: number) => {
    shift.x = dx * (u - 0.5);
    shift.z = dz * (u - 0.5);
    return girthAt(headFirst ? u : 1 - u);
  };
  /** 一度に通る体は、広がりも大きさも体の場所で変えない */
  const drawnOut = clamp(span / 0.4, 0, 1);
  /** along と across は体の向きとその横。中心からのずれ (o*) は陰影に使う */
  function put(i: number, along: number, across: number, y: number, r: number, alpha: number, erosion: number, kind: number, vAlong = 0, vAcross = 0, vy = 0) {
    alpha *= thinned(share, random(seed, i, 13));
    if (count >= capacity || alpha <= 0.004) return;
    const x = forward.x * along - forward.z * across + shift.x;
    const z = forward.z * along + forward.x * across + shift.z;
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
  function each(base: number, n: number, body: (i: number, h: (channel: number) => number, turn: number, k: number) => void) {
    for (let k = 0; k < n; k++) {
      const i = base + k;
      if (thinned(share, random(seed, i, 13)) === 0) continue;
      // 黄金角で並べると、何個で打ち切っても周りに偏らない
      const turn = k * 2.39996 + seed + (random(seed, i, 0) - 0.5) * 0.9;
      body(i, (channel) => random(seed, i, channel), turn, k);
    }
  }
  const power = 0.45 + 0.55 * strength;
  // 出るときの水は体に引きずられた塊なので、砕けて漂わずに、上りも下りも自由落下より少し速く動いてそのまま落ちる
  const hurry = leaving ? 1.15 : 1;
  const fall = leaving ? 0.6 * GRAVITY : FALL;
  /** 速さ up で打ち上げた塊の、いまの高さ、まだ見えている割合、上下の速さ */
  const thrown = (up: number, l: number, r: number) => {
    const t = l * hurry;
    const y = arc(up, t, fall);
    const falling = t * GRAVITY > up;
    // 頂点を過ぎた後の落ちる速さは arc の傾き
    const vy = hurry * (falling ? -2 * fall * (t - up / GRAVITY) : up - GRAVITY * t);
    let shown = smoothstep(l / 0.08) * smoothstep(y / (r * 0.8) + 0.9);
    // 出るときの塊は上り切るまで濃いままで、下りながら薄れて、水面に並ばずに消える
    if (leaving && falling) shown *= 1 - smoothstep((1 - (y * 2 * GRAVITY) / (up * up) - 0.5) / 0.45);
    return { y, vy, shown };
  };
  /** 王冠の高さは向きごとに違えて、同じ高さのドーム形にしない */
  const jet = (turn: number) => 0.45 + 0.75 * random(seed, Math.floor((turn % (Math.PI * 2)) * 1.6), 40);
  /** 途中で引き返した体は、その後に生まれるはずの水を飛ばさない */
  const born = (l: number) => l > 0 && age - l <= splash.stop;
  /** 通る順に並べると、描く数を減らしても端から端まで残る */
  const along = (k: number) => (k * 0.618034) % 1;

  // 先の端が水面に触れた所から、まわりへ弾ける水
  each(700, leaving ? 70 : 30, (i, h, turn) => {
    const l = age - h(1) * 0.08;
    if (!born(l)) return;
    const g = passing(0);
    const out_ = (girth * (leaving ? 1.6 + 3 * h(2) : 0.8 + 1.6 * h(2))) / rise;
    const drag = 1.2 / rise;
    const travel = girth * g * (0.5 + 0.6 * h(3)) + (out_ * (1 - Math.exp(-drag * l))) / drag;
    const up = Math.sqrt(2 * GRAVITY * height * (leaving ? 0.2 + 0.8 * h(4) ** 1.5 : 0.04 + 0.2 * h(4)) * jet(turn));
    const r = size * (leaving ? 0.022 + 0.05 * h(5) ** 2 : 0.01 + 0.032 * h(5) ** 2) * power * (1 + (1.1 * l) / rise);
    const { y, vy, shown } = thrown(up, l, r);
    const alpha = 0.95 * shown * (leaving ? 1 : 1 - smoothstep((l / rise - 0.8) / 0.9));
    const speed = out_ * Math.exp(-drag * l);
    put(i, Math.cos(turn) * travel, Math.sin(turn) * travel, Math.max(y, r * 0.15), r, alpha, l / (2 * rise), PUFF_AIR, Math.cos(turn) * speed, Math.sin(turn) * speed, vy);
  });
  if (leaving) {
    // 胴と水面の境目から引き上げられて、落ち続ける水
    each(0, 100, (i, h, turn, k) => {
      const u = along(k);
      const l = age - u * span - h(2) * 0.12;
      if (!born(l)) return;
      const g = passing(u);
      const out_ = (radius * (0.15 + 0.5 * h(3))) / rise;
      const drag = 1.5 / rise;
      const travel = girth * g * (0.9 + 0.3 * h(6)) + (out_ * (1 - Math.exp(-drag * l))) / drag;
      const up = Math.sqrt(2 * GRAVITY * height * g * (0.12 + 0.7 * h(4) ** 1.4) * jet(turn));
      const r = size * (0.018 + 0.046 * h(5) ** 2) * power * (0.45 + 0.55 * g) * (1 + (1.1 * l) / rise);
      const { y, vy, shown } = thrown(up, l, r);
      const alpha = 0.95 * shown;
      const speed = out_ * Math.exp(-drag * l);
      put(i, Math.cos(turn) * travel * 1.2, Math.sin(turn) * travel, Math.max(y, r * 0.15), r, alpha, l / (2.4 * rise) + (0.3 * Math.max(0, y)) / height, PUFF_AIR,
        Math.cos(turn) * speed, Math.sin(turn) * speed, vy);
    });
    // 体に引き上げられる、高い水。体の向きへ傾いて上がる
    each(600, 60, (i, h, _turn, k) => {
      const u = along(k) * 0.85;
      const l = age - u * span - 0.15 * h(1) * rise;
      if (!born(l)) return;
      const g = passing(u);
      const up = Math.sqrt(2 * GRAVITY * height * g * (0.2 + 0.8 * h(4)));
      const lean = size * 0.12 * h(2) * (1 - Math.exp(-l / rise));
      const across = girth * g * (h(3) < 0.5 ? -1 : 1) * (0.6 + 0.5 * h(7)) * (1 + l / rise);
      const r = size * (0.012 + 0.026 * h(5) * (1 - h(4) * 0.6)) * power * (0.5 + 0.5 * g) * (1 + (0.8 * l) / rise);
      const { y, vy, shown } = thrown(up, l, r);
      const alpha = 0.95 * shown;
      put(i, lean, across, Math.max(y, r * 0.15), r, alpha, (0.8 * l) / rise, PUFF_AIR, (size * 0.12) / rise, 0, vy);
    });
    // 尾びれが抜けるときの、最後のひと跳ね
    each(200, 24, (i, h, _turn, k) => {
      const l = age - span - h(1) * 0.08;
      if (!born(l)) return;
      passing(1);
      const side = k % 2 === 0 ? 1 : -1;
      const out_ = (side * girth * (1 + 3 * h(2))) / rise;
      const travel = side * girth * 1.5 * h(3) + out_ * rise * (1 - Math.exp(-l / rise));
      const up = Math.sqrt(2 * GRAVITY * height * (0.12 + 0.45 * h(4)));
      const r = size * (0.01 + 0.022 * h(5)) * power * (1 + (0.8 * l) / rise);
      const { y, vy, shown } = thrown(up, l, r);
      const alpha = 0.95 * shown;
      put(i, girth * (h(6) - 0.5), travel, Math.max(y, r * 0.15), r, alpha, l / (2.2 * rise), PUFF_AIR, 0, out_ * Math.exp(-l / rise), vy);
    });
  } else {
    // 胴が沈むにつれて、外へ大きく広がりながら立ち上がる壁
    each(0, 140, (i, h, turn, k) => {
      const u = along(k);
      const l = age - u * span - h(1) * 0.22 * rise;
      if (!born(l)) return;
      const g = passing(u);
      const grown = 1 - (1 - (0.45 + 0.75 * u)) * drawnOut;
      const out_ = (radius * grown * (0.45 + 1.1 * h(2))) / rise;
      const drag = 1.5 / rise;
      const travel = radius * grown * (0.2 + 0.45 * h(3)) + (out_ * (1 - Math.exp(-drag * l))) / drag;
      const up = Math.sqrt(2 * GRAVITY * height * (1 - (1 - g) * drawnOut * 0.6) * Math.min(1, (0.08 + 0.75 * h(4) ** 1.4) * jet(turn)));
      const r = size * (0.012 + 0.046 * h(5) ** 2) * power * (1 + (1.1 * l) / rise);
      const { y, vy, shown } = thrown(up, l, r);
      // 高く飛んだ塊は、ばらけて丸い玉に見えないように早く薄くする
      const loose = 1 - 0.5 * smoothstep((y / height - 0.45) / 0.45);
      const alpha = 0.95 * shown * loose * (1 - smoothstep((l / rise - 1.2) / 1.2));
      const speed = out_ * Math.exp(-drag * l);
      put(i, Math.cos(turn) * travel * 1.35, Math.sin(turn) * travel * 0.85, Math.max(y, r * 0.15), r, alpha, l / (2.4 * rise) + (0.3 * Math.max(0, y)) / height, PUFF_AIR,
        Math.cos(turn) * speed * 1.35, Math.sin(turn) * speed * 0.85, vy);
    });
    // 体が沈み切ってから中央に立つ柱
    each(200, 100, (i, h, turn) => {
      const l = age - span - rise * (0.05 + 0.3 * h(1));
      if (!born(l)) return;
      shift.x = shift.z = 0;
      const reach = h(4);
      const up = Math.sqrt(2 * GRAVITY * height * (0.15 + 1.4 * reach));
      const wide = size * (0.014 + 0.028 * (1 - reach) + 0.008 * h(5)) * power * (1 + (0.7 * l) / rise);
      const { y, vy, shown } = thrown(up, l, wide);
      // 頂点から落ちた割合。細いまま落とすと柱が棒の形で残るので、落ちるにつれて横へばらす。
      // 落ちた塊から消すと柱の上だけが宙に残るので、薄くするのは高さによらず時間で決める
      const down = vy < 0 ? clamp(1 - (y * 2 * GRAVITY) / (up * up), 0, 1) : 0;
      const scatter = radius * (0.3 + 0.7 * h(6));
      const travel = radius * 0.13 * Math.sqrt(h(2)) * (1 + l / rise) + scatter * down;
      const speed = vy < 0 ? (scatter * -vy * 2 * GRAVITY) / (up * up) : 0;
      const r = wide * (1 + 0.6 * down);
      const alpha = 0.95 * shown * (1 - 0.65 * smoothstep((down - 0.3) / 0.7)) * (1 - smoothstep((l / rise - 1.2) / 1.1));
      put(i, Math.cos(turn) * travel, Math.sin(turn) * travel, Math.max(y, r * 0.15), r, alpha, l / (2.6 * rise), PUFF_AIR,
        Math.cos(turn) * speed, Math.sin(turn) * speed, vy);
    });
  }
  // 根元を厚くする、低く這う白波
  each(300, 40, (i, h, turn, k) => {
    const u = along(k);
    const l = age - u * span - h(1) * 0.15;
    if (!born(l)) return;
    const g = passing(u);
    const spread = 1 - Math.exp((-1.2 * l) / rise);
    const travel = girth * g * drawnOut + radius * (0.2 + (0.3 + 1.2 * h(2)) * spread) * (leaving ? 0.8 : 1);
    const r = size * (0.035 + 0.03 * h(5)) * power * (1 + spread) * (leaving ? 0.8 : 1);
    const alpha = 0.9 * smoothstep(l / 0.1) * (1 - smoothstep((l - rise * (leaving ? 0.4 : 1)) / ((leaving ? 1 : 1.6) * rise)));
    const y = r * 0.35 + height * 0.08 * h(3) * Math.sin(Math.PI * clamp(l / (1.5 * rise), 0, 1));
    put(i, Math.cos(turn) * travel * 1.2, Math.sin(turn) * travel * 0.9, y, r, alpha, l / (3 * rise), PUFF_AIR);
  });
  // 後に残って風に流れる霧
  each(400, 26, (i, h, turn, k) => {
    const u = along(k);
    const l = age - u * span - rise * (0.35 + 0.5 * h(1));
    if (!born(l)) return;
    passing(u);
    const travel = radius * (0.3 + 0.9 * h(2)) * (1 + 0.25 * Math.sqrt(l));
    const r = size * (0.065 + 0.07 * h(5)) * power * (1 + 0.45 * Math.sqrt(l));
    const y = height * (0.12 + 0.5 * h(3)) * Math.exp(-l * (0.12 + 0.25 * h(4))) + r * 0.2;
    const alpha = 0.3 * smoothstep(l / rise) * (1 - smoothstep((age - 2.2) / 3));
    // 風に乗る速さを塊ごとに変えて、同じ形のまま流れないように引きちぎる
    const blown = DRIFT * l * (0.1 + 3.6 * h(6));
    put(i, Math.cos(turn) * travel + (WIND.x * forward.x + WIND.z * forward.z) * blown,
      Math.sin(turn) * travel + (WIND.z * forward.x - WIND.x * forward.z) * blown, y, r, alpha, 0.2 + l / 6, PUFF_MIST);
  });
  // 先の端が破る所を囲む泡。水の中のカメラには、水面の上の水は見えない
  each(800, leaving ? 30 : 0, (i, h, turn) => {
    const l = age - h(1) * 0.1;
    if (!born(l)) return;
    passing(0);
    const travel = radius * (0.25 + 0.5 * h(3)) * (1 + 0.8 * l);
    const r = size * (0.02 + 0.035 * h(5)) * power;
    const y = Math.min(-size * (0.02 + 0.07 * h(2)) + (0.3 + 0.7 * h(4)) * l, -r * 0.6);
    const alpha = 0.9 * smoothstep(l / 0.05) * (1 - smoothstep((l - 0.6 - h(6)) / 1.2));
    put(i, Math.cos(turn) * travel, Math.sin(turn) * travel, y, r, alpha, 0.15 + l / 4, PUFF_WATER);
  });
  // 水面の下の泡の雲
  each(500, leaving ? 14 : 44, (i, h, turn, k) => {
    const u = along(k);
    const l = age - u * span;
    if (!born(l)) return;
    passing(u);
    const sink = smoothstep(l / 0.5);
    const depth = size * (leaving ? 0.12 : 0.35) * power * (0.15 + 0.85 * h(2));
    const travel = radius * (0.1 + 0.55 * h(3)) * (1 + 0.35 * l);
    const r = size * (0.025 + 0.05 * h(5)) * power * (1 + 0.2 * l);
    const y = Math.min(-depth * sink + (0.3 + 0.7 * h(4)) * l, -r * 0.6);
    const alpha = 0.85 * smoothstep(l / 0.05) * (1 - smoothstep((l - 0.8 - h(1)) / 3));
    put(i, Math.cos(turn) * travel, Math.sin(turn) * travel * 0.8, y, r, alpha, 0.15 + l / 5, PUFF_WATER);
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
    const lift = Math.sin(Math.PI * phase) * c.wide * (c.churn * (0.1 + 0.6 * h(4) ** 2) + c.lift * (0.3 + 1.2 * h(4) ** 2));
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
