import { headSwell } from '../whale/headSwell';
import { anchorOf } from '../whale/individual';
import { SPECIES, type SpeciesId } from '../whale/species';
import type { Vec3 } from './flight';
import type { Npc } from './herd';

/** 吹いた潮が消えるまでの秒数 */
export const SPOUT_LIFE = 5;
export const MIN_SPOUT_INTERVAL = 12;
const MAX_SPOUT_INTERVAL = 55;
/** 群れの仲間が続いて吹く確率と、遅れの秒数 */
const ANSWER_CHANCE = 0.45;
const ANSWER_DELAY: [number, number] = [0.8, 3.5];
const POOL_SIZE = 32;

/** 吹き出した瞬間の潮。position はワールド座標で、クジラが進んでもその場に残る */
export interface Spout {
  species: SpeciesId;
  position: Vec3;
  direction: Vec3;
  /** 頭を大きく描く画風で、position に足すずれ */
  swell: Vec3;
  /** 吹いた個体の向き */
  yaw: number;
  /** 種の基準の体長に対する、吹いた個体の体長の比 */
  size: number;
  start: number;
  seed: number;
}

export const createSpoutPool = (): Spout[] =>
  Array.from({ length: POOL_SIZE }, () => ({
    species: 'humpback',
    position: { x: 0, y: 0, z: 0 },
    direction: { x: 0, y: 1, z: 0 },
    swell: { x: 0, y: 0, z: 0 },
    yaw: 0,
    size: 1,
    start: -Infinity,
    seed: 0,
  }));

/** 体の座標のベクトルを、orientBody と同じ順で回して out に入れる */
export function rotate(out: Vec3, x: number, y: number, z: number, npc: Pick<Npc, 'yaw' | 'pitch' | 'roll'>) {
  const cosRoll = Math.cos(npc.roll);
  const sinRoll = Math.sin(npc.roll);
  const up = y * cosRoll - z * sinRoll;
  const side = y * sinRoll + z * cosRoll;
  const cosPitch = Math.cos(npc.pitch);
  const sinPitch = Math.sin(npc.pitch);
  const forward = x * cosPitch - up * sinPitch;
  const cosYaw = Math.cos(npc.yaw);
  const sinYaw = Math.sin(npc.yaw);
  out.x = forward * cosYaw - side * sinYaw;
  out.y = x * sinPitch + up * cosPitch;
  out.z = forward * sinYaw + side * cosYaw;
}

/** 一番古い枠を使って潮を足す */
export function emitSpout(pool: Spout[], npc: Npc, time: number): void {
  let spout = pool[0];
  for (const other of pool) if (other.start < spout.start) spout = other;
  const { individual } = npc;
  const species = SPECIES[individual.species];
  const { blowhole, length } = species.variants.find((v) => v.id === individual.variant)!;
  const [x, y, z] = anchorOf(individual, blowhole.position);
  rotate(spout.position, x, y, z, npc);
  const swollen = headSwell(x / (length * individual.scale)) - 1;
  rotate(spout.swell, 0, y * swollen, z * swollen, npc);
  spout.position.x += npc.position.x;
  spout.position.y += npc.position.y;
  spout.position.z += npc.position.z;
  rotate(spout.direction, ...blowhole.direction, npc);
  spout.species = individual.species;
  spout.yaw = npc.yaw;
  spout.size = individual.length / species.length;
  spout.start = time;
  spout.seed = npc.id;
}

export const spoutInterval = (random: () => number) =>
  MIN_SPOUT_INTERVAL + random() * (MAX_SPOUT_INTERVAL - MIN_SPOUT_INTERVAL);

/** 時間になった頭に潮を吹かせる。群れの仲間は少し遅れて続くことがある */
export function stepSpouts(pool: Spout[], whales: readonly Npc[], time: number, random: () => number): void {
  for (const npc of whales) {
    if (time < npc.nextSpout || npc.opacity < 1 || npc.position.y < 0) continue;
    const { answering } = npc;
    emitSpout(pool, npc, time);
    npc.lastSpout = time;
    npc.nextSpout = time + spoutInterval(random);
    npc.answering = false;
    // 続いて吹いた潮が次を誘うと、群れが吹き続ける
    if (answering) continue;
    for (const other of whales) {
      if (other === npc || random() >= ANSWER_CHANCE) continue;
      const answer = time + ANSWER_DELAY[0] + random() * (ANSWER_DELAY[1] - ANSWER_DELAY[0]);
      if (answer >= other.nextSpout || answer - other.lastSpout < MIN_SPOUT_INTERVAL) continue;
      other.nextSpout = answer;
      other.answering = true;
    }
  }
}
