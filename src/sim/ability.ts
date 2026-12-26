import type { SpeciesId } from '../whale/species';
import { addCloud, cloudsNear, placedPuff, PUFF_SQUASH, removeCloud, setCloudStrength, WIND, type Puff } from './clouds';
import type { Vec3 } from './flight';
import { createGestures, PLAYER_BODY, spiral, startGesture, twist, type Gestures } from './gesture';
import type { Herd, Surroundings } from './herd';
import { createRandom, smoothstep } from './math';
import { rotate } from './spouts';
import type { World } from './world';

/** 空の担当が用意する、夜空の演出 */
export interface NightShow {
  summonAurora(toward: { x: number; z: number }, strength: number): void;
  summonShootingStar(): void;
}

export interface AbilityContext {
  world: World;
  herd: Herd;
  around: Surroundings;
  sky: NightShow | undefined;
  /** 牙の長さの割合 (0〜1)。牙が無ければ 0 */
  tusk: number;
}

/** 特技で飛ぶ粒。位置は絶対座標で、from から to へ進む */
export interface Mote {
  born: number;
  life: number;
  size: number;
  kind: 'vapor' | 'spark';
  from: Vec3;
  to: Vec3;
}

export interface Echo {
  origin: Vec3;
  direction: Vec3;
  start: number;
  /** 波の先端までの距離 (m) */
  radius: number;
  /** 0 なら出ていない */
  strength: number;
}

interface Task {
  at: number;
  run(context: AbilityContext): void;
}

export interface Abilities {
  gestures: Gestures;
  motes: Mote[];
  /** シロナガスの口の開き (0〜1) */
  mouth: number;
  /** イッカクの牙の光 (0〜1) */
  glow: number;
  echo: Echo;
  /** 使った特技。start から duration の間は、次を使えない */
  species: SpeciesId;
  start: number;
  duration: number;
  /** 特技で作った雲の id。古いものから消す */
  breaths: string[];
  /** 飲みかけの雲の id */
  swallowing: string | undefined;
  rings: string[];
  tasks: Task[];
  random: () => number;
}

const MOTES = 240;
const DURATION: Record<SpeciesId, number> = { blue: 11, humpback: 8, sperm: 6, orca: 4, narwhal: 6 };
/** 口に入る雲を探す距離。雲の表面から口までの長さ (m) */
const SWALLOW_REACH = 150;
const ECHO_SPEED = 700;
const ECHO_SECONDS = 5;
const RING_RADIUS = 45;
/** 雲の輪を作る、体の前の距離 (m)。近いと、できた直後に突っ込んで何も見えなくなる */
const RING_AHEAD = 260;
const MAX_RINGS = 3;
const RING_BUBBLES = 64;
/** 写実の画風では輪の雲が形にならないので、輪をくぐるまで泡の粒を残す */
const RING_BUBBLE_SECONDS = 22;
const MAX_BREATHS = 12;
/** 仲間が 1 頭ずつ遅れてひねる間隔 (秒) */
const TWIST_DELAY = 0.35;

export const createAbilities = (seed: number): Abilities => ({
  gestures: createGestures(),
  motes: Array.from({ length: MOTES }, () => ({
    born: -Infinity,
    life: 0,
    size: 0,
    kind: 'vapor',
    from: { x: 0, y: 0, z: 0 },
    to: { x: 0, y: 0, z: 0 },
  })),
  mouth: 0,
  glow: 0,
  echo: { origin: { x: 0, y: 0, z: 0 }, direction: { x: 1, y: 0, z: 0 }, start: -Infinity, radius: 0, strength: 0 },
  species: 'blue',
  start: -Infinity,
  duration: 0,
  breaths: [],
  swallowing: undefined,
  rings: [],
  tasks: [],
  random: createRandom(seed),
});

/** 体の傾きに沿った、前 ahead、上 up、右 right の位置 */
function beside({ player }: Surroundings, ahead: number, up: number, right: number): Vec3 {
  const at = { x: 0, y: 0, z: 0 };
  rotate(at, ahead, up, right, player);
  at.x += player.x;
  at.y += player.y;
  at.z += player.z;
  return at;
}

function emit(
  abilities: Abilities,
  time: number,
  kind: Mote['kind'],
  from: Vec3,
  to: Vec3,
  size: number,
  life: number,
): void {
  let mote = abilities.motes[0];
  for (const other of abilities.motes) if (other.born + other.life < mote.born + mote.life) mote = other;
  Object.assign(mote, { born: time, life, size, kind });
  Object.assign(mote.from, from);
  Object.assign(mote.to, to);
}

const jitter = (abilities: Abilities, at: Vec3, spread: number): Vec3 => ({
  x: at.x + (abilities.random() - 0.5) * spread,
  y: at.y + (abilities.random() - 0.5) * spread,
  z: at.z + (abilities.random() - 0.5) * spread,
});

/** 絶対座標の点を、雲の座標系 (風で流れる前の位置) にする */
const toCloud = ({ clock }: World, { x, y, z }: Vec3) => ({
  x: x - WIND.x * clock.weatherSeconds,
  y,
  z: z - WIND.z * clock.weatherSeconds,
});

/** 作った雲の id を覚え、多すぎる分は古いものから消す */
function keep(world: World, ids: string[], id: string, limit: number): void {
  ids.push(id);
  while (ids.length > limit) removeCloud(world.clouds, ids.shift()!);
}

function after(abilities: Abilities, time: number, run: Task['run']): void {
  abilities.tasks.push({ at: time, run });
}

/** 口の先にある雲。体より後ろの雲と、特技で吐いた雲は吸わない */
function cloudAtMouth(abilities: Abilities, { world, around }: AbilityContext, mouth: Vec3) {
  const at = toCloud(world, mouth);
  const body = toCloud(world, around.player);
  const ahead = { x: Math.cos(around.player.yaw), z: Math.sin(around.player.yaw) };
  let best: { id: string; center: Vec3; puffs: Puff[]; distance: number } | undefined;
  for (const { cloud, strength } of cloudsNear(world.clouds, at.x, at.z, SWALLOW_REACH)) {
    if (abilities.breaths.includes(cloud.id)) continue;
    const puffs = cloud.puffs.map((puff) => placedPuff(cloud, puff, strength));
    for (const puff of puffs) {
      if ((puff.x - body.x) * ahead.x + (puff.z - body.z) * ahead.z <= 0) continue;
      const distance = Math.hypot(puff.x - at.x, (puff.y - at.y) / PUFF_SQUASH, puff.z - at.z) - puff.radius;
      if (distance < SWALLOW_REACH && (!best || distance < best.distance)) {
        best = { id: cloud.id, center: puff, puffs, distance };
      }
    }
  }
  return best;
}

function swallow(abilities: Abilities, context: AbilityContext, time: number): void {
  const { around } = context;
  const { length } = around.player;
  const found = cloudAtMouth(abilities, context, beside(around, length * 0.5, 0, 0));
  if (!found) return;
  abilities.swallowing = found.id;
  const drift = () => ({ x: WIND.x * context.world.clock.weatherSeconds, z: WIND.z * context.world.clock.weatherSeconds });
  for (let step = 0; step < 5; step++) {
    after(abilities, time + 0.8 + step * 0.45, ({ world, herd, around }) => {
      setCloudStrength(world.clouds, found.id, 1 - (step + 1) / 5);
      if (step === 4) {
        removeCloud(world.clouds, found.id);
        abilities.swallowing = undefined;
      }
      const mouth = beside(around, length * 0.42, -length * 0.04, 0);
      const { x, z } = drift();
      for (let i = 0; i < 24; i++) {
        const puff = found.puffs[Math.floor(abilities.random() * found.puffs.length)];
        const from = jitter(abilities, { x: puff.x + x, y: puff.y, z: puff.z + z }, puff.radius);
        emit(abilities, herd.time, 'vapor', from, mouth, puff.radius * 0.35, 0.8 + abilities.random() * 0.5);
      }
    });
  }
  // 飲んだ後、口の脇のひげの間から細い雲にして流し出す
  for (let at = 5; at < 8.5; at += 0.07) {
    after(abilities, time + at, ({ herd, around }) => {
      const { length, speed } = around.player;
      for (const side of [-1, 1]) {
        const life = 0.7 + abilities.random() * 0.5;
        const corner = beside(around, length * 0.3, -length * 0.06, side * length * 0.11);
        // 粒はその場に残るので、泳いで進む分を足して、体に沿って短くたなびかせる
        const ahead = length * 0.3 + speed * life - 4 - abilities.random() * 12;
        const to = beside(around, ahead, -length * 0.12, side * length * (0.16 + abilities.random() * 0.1));
        emit(abilities, herd.time, 'vapor', corner, to, 0.9, life);
      }
    });
  }
  for (let step = 0; step < 6; step++) {
    after(abilities, time + 5 + step * 0.6, ({ world, around }) => {
      for (const side of [-1, 1]) {
        // 後ろから追うカメラが突っ込まないように、横と下へ外す
        const tail = beside(around, -length * 1.2, -length * 0.7, side * length * 1.6);
        const at = toCloud(world, tail);
        const puffs = Array.from({ length: 7 }, (_, i) => {
          const back = i * 4;
          return {
            x: -Math.cos(around.player.yaw) * back,
            y: at.y + (abilities.random() - 0.5) * 2,
            z: -Math.sin(around.player.yaw) * back,
            radius: 3 + abilities.random() * 2,
          };
        });
        const id = addCloud(world.clouds, { x: at.x, z: at.z, base: at.y - 6, puffs });
        setCloudStrength(world.clouds, id, 0.45);
        keep(world, abilities.breaths, id, MAX_BREATHS);
      }
    });
  }
}

/** らせんを描いて泳ぎながら泡のように粒を吐き、行く手に雲の輪を残す */
function bubble(abilities: Abilities, _: AbilityContext, time: number): void {
  const gesture = spiral();
  startGesture(abilities.gestures, PLAYER_BODY, gesture, time);
  for (let at = 0.2; at < gesture.duration; at += 0.1) {
    after(abilities, time + at, ({ herd, around }) => {
      const { right = 0, up = 0 } = gesture.at(at / gesture.duration);
      const mouth = beside(around, around.player.length * 0.4, up, right);
      emit(abilities, herd.time, 'vapor', mouth, jitter(abilities, mouth, 8), 0.8 + abilities.random(), 2.5);
    });
  }
  after(abilities, time + gesture.duration, ({ world, around }) => {
    const center = toCloud(world, beside(around, RING_AHEAD, RING_RADIUS * 0.2, 0));
    const { yaw } = around.player;
    const puffs = Array.from({ length: 18 }, (_, i) => {
      const angle = (i / 18) * 2 * Math.PI;
      const side = Math.cos(angle) * RING_RADIUS;
      return { x: -Math.sin(yaw) * side, y: center.y + Math.sin(angle) * RING_RADIUS, z: Math.cos(yaw) * side, radius: 8 };
    });
    const id = addCloud(world.clouds, { x: center.x, z: center.z, base: center.y - RING_RADIUS - 10, puffs });
    keep(world, abilities.rings, id, MAX_RINGS);
    for (let i = 0; i < RING_BUBBLES; i++) {
      after(abilities, time + gesture.duration + (i / RING_BUBBLES) * 1.5, ({ world, herd }) => {
        const angle = (i / RING_BUBBLES) * 2 * Math.PI;
        const side = Math.cos(angle) * RING_RADIUS;
        const from = {
          x: center.x + WIND.x * world.clock.weatherSeconds - Math.sin(yaw) * side,
          y: center.y + Math.sin(angle) * RING_RADIUS,
          z: center.z + WIND.z * world.clock.weatherSeconds + Math.cos(yaw) * side,
        };
        // 時計を止めても風は吹くので、雲が流れる速さは 1 倍を下回らない
        const drift = RING_BUBBLE_SECONDS * Math.max(1, world.clock.speed);
        const to = { x: from.x + WIND.x * drift, y: from.y, z: from.z + WIND.z * drift };
        emit(abilities, herd.time, 'vapor', from, to, 4.5, RING_BUBBLE_SECONDS);
      });
    }
  });
}

function click(abilities: Abilities, { around }: AbilityContext, time: number): void {
  const { echo } = abilities;
  echo.start = time;
  Object.assign(echo.origin, beside(around, around.player.length * 0.5, 0, 0));
  rotate(echo.direction, 1, 0, 0, around.player);
}

const isNight = (hour: number) => hour < 5.5 || hour >= 18.5;

function shine(abilities: Abilities, context: AbilityContext, time: number): void {
  const { world, around, sky } = context;
  if (sky && isNight(world.clock.hour)) {
    sky.summonAurora({ x: Math.cos(around.player.yaw), z: Math.sin(around.player.yaw) }, 1);
    sky.summonShootingStar();
    return;
  }
  for (let at = 0.3; at < 4; at += 0.04) {
    after(abilities, time + at, ({ herd, around, tusk }) => {
      const { length, speed } = around.player;
      // 牙が無ければ、額から出す
      const tip = beside(around, length * (0.5 + 0.45 * tusk), 0, 0);
      // 粒はその場に残るので、泳いで進む分を足して、牙の周りから後ろへゆっくり流す
      const life = 0.8 + abilities.random() * 0.6;
      const to = beside(
        around,
        speed * life * 0.8 + length * (abilities.random() - 0.3),
        (abilities.random() - 0.4) * length * 0.7,
        (abilities.random() - 0.5) * length * 0.7,
      );
      emit(abilities, herd.time, 'spark', tip, to, 0.1 + abilities.random() * 0.12, life);
    });
  }
}

/** 一緒に泳ぐ群れがいれば、少しずつ遅れて同じひねりをする */
function dance(abilities: Abilities, { herd }: AbilityContext, time: number): void {
  const gesture = twist();
  startGesture(abilities.gestures, PLAYER_BODY, gesture, time);
  let order = 0;
  for (const pod of herd.pods) {
    if (!pod.company) continue;
    for (const whale of pod.whales) startGesture(abilities.gestures, whale, gesture, time + ++order * TWIST_DELAY);
  }
  // ひねっている途中の仲間にもう一度始めると、姿勢が跳ぶ
  abilities.duration = Math.max(abilities.duration, order * TWIST_DELAY + gesture.duration);
}

const USE: Record<SpeciesId, (abilities: Abilities, context: AbilityContext, time: number) => void> = {
  blue: swallow,
  humpback: bubble,
  sperm: click,
  orca: dance,
  narwhal: shine,
};

/** 特技の途中で別の種のクジラになったら、やりかけを捨てる */
function settle(abilities: Abilities, { world, around }: AbilityContext): void {
  if (abilities.species === around.player.species) return;
  abilities.species = around.player.species;
  dropAbility(abilities, world);
}

/** 特技のやりかけを捨てる */
export function dropAbility(abilities: Abilities, world: World): void {
  abilities.tasks = [];
  abilities.start = -Infinity;
  abilities.duration = 0;
  abilities.echo.start = -Infinity;
  for (const mote of abilities.motes) mote.born = -Infinity;
  if (abilities.swallowing) removeCloud(world.clouds, abilities.swallowing);
  abilities.swallowing = undefined;
  abilities.gestures.delete(PLAYER_BODY);
}

/** プレイヤーの種の特技を出す。前の特技が終わるまでは出ない */
export function useAbility(abilities: Abilities, context: AbilityContext): boolean {
  settle(abilities, context);
  const { time } = context.herd;
  if (time < abilities.start + abilities.duration) return false;
  const { species } = abilities;
  abilities.start = time;
  abilities.duration = DURATION[species];
  USE[species](abilities, context, time);
  return true;
}

const hump = (t: number, rise: number, fall: number, end: number) =>
  smoothstep(t / rise) * (1 - smoothstep((t - fall) / (end - fall)));

export function stepAbility(abilities: Abilities, context: AbilityContext, dt: number): void {
  if (dt <= 0) return;
  settle(abilities, context);
  const { time } = context.herd;
  if (abilities.tasks.length > 0) {
    const due = abilities.tasks.filter((task) => task.at <= time);
    if (due.length > 0) abilities.tasks = abilities.tasks.filter((task) => task.at > time);
    for (const task of due) task.run(context);
  }

  const t = time - abilities.start;
  abilities.mouth = abilities.species === 'blue' && t < 5 ? hump(t, 1, 3.5, 5) : 0;
  abilities.glow = abilities.species === 'narwhal' && t < 5 ? hump(t, 0.6, 3.5, 5) : 0;

  const { echo } = abilities;
  const age = time - echo.start;
  echo.radius = age * ECHO_SPEED;
  echo.strength = age < ECHO_SECONDS ? 1 - smoothstep((age - 2.5) / (ECHO_SECONDS - 2.5)) : 0;
}
