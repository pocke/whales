import { whaleCall } from '../audio/calls';
import type { SpeciesId } from '../whale/species';
import type { Vec3 } from './flight';
import type { Herd, Npc, Pod, Surroundings } from './herd';
import { createRandom } from './math';

export const PLAYER_CALL_INTERVAL = 2.5;
/** 声が届く速さ (m/s)。実際の水中より遅くして、距離で返事が遅れるのがわかるようにする */
const SOUND_SPEED = 300;
const ANSWER_OTHER_CHANCE = 0.35;
const MORE_ANSWERS_CHANCE = 0.6;
const MAX_ANSWERS = 3;
/** 返事をした群れがプレイヤーへ寄ってくる秒数 */
const DRAWN_SECONDS = 75;
const RING_POOL = 24;
export const RING_LIFE = 4;
/** プレイヤーが次の歌を歌えるまでの秒数 */
const PLAYER_SONG_INTERVAL = 30;
/** ザトウが長い歌を歌い始めてから次の歌を始めるまで、少なくとも空ける秒数 */
export const SONG_REST = 150;
const SONG_CHANCE = 0.5;

/** 届く距離 (m)、返事までの間と、仲間どうしで鳴く間隔 (秒) */
export const VOICES: Record<SpeciesId, { range: number; think: [number, number]; every: [number, number] }> = {
  blue: { range: 2500, think: [3, 6], every: [60, 130] },
  humpback: { range: 1800, think: [2, 4], every: [30, 70] },
  sperm: { range: 1400, think: [1.2, 2.5], every: [20, 45] },
  orca: { range: 1100, think: [0.5, 1.6], every: [14, 35] },
  narwhal: { range: 900, think: [0.4, 1.2], every: [10, 30] },
};

export type RingKind =
  /** プレイヤーの声 */
  | 'call'
  /** プレイヤーへの返事。鳴いたクジラから広がる */
  | 'reply'
  /** 返事をしたクジラの方向。プレイヤーを中心にした弧 */
  | 'toward'
  /** 他のクジラどうしの声 */
  | 'distant';

export interface Ring {
  start: number;
  kind: RingKind;
  /** ワールド座標。follow があれば、毎回そこへ合わせる */
  position: Vec3;
  follow?: Vec3;
  /** 鳴いた個体の体長 */
  length: number;
  bearing: number;
}

export interface Sound {
  species: SpeciesId;
  kind: 'call' | 'reply' | 'song';
  position: Vec3;
  seed: number;
  /** 鳴いている間、音源が付いていく先 */
  follow?: Vec3;
  /** 何回目の歌か */
  variation?: number;
}

interface Pending {
  at: number;
  npc: Npc;
  pod: Pod;
  toPlayer: boolean;
  kind: Sound['kind'];
  /** 呼ばれた返事ではなく、群れに迎えた合図 */
  greeting?: boolean;
  /** 歌い終わりを待って返す声。輪と弧は出し、群れはもう呼び寄せてある */
  late?: boolean;
}

export interface Chorus {
  /** 使い回す枠。start から RING_LIFE 秒を過ぎた枠は空き */
  rings: Ring[];
  /** 鳴らすべき音。読んだ側が空にする */
  sounds: Sound[];
  pending: Pending[];
  nextCall: number;
  nextSong: number;
  nextPlayerSong: number;
  songs: number;
  /** 歌っている個体が、歌い終わる時刻 */
  singing: WeakMap<Npc, number>;
  /** 鳴いたり返事をしたりした個体が、その声を終える時刻 */
  calling: WeakMap<Npc, number>;
  playerCallEnd: number;
  playerSongEnd: number;
  /** 音を消している間は、歌が聞こえないので声を塞がない */
  muted: boolean;
  /** プレイヤーを迎えたことを知らせ済みの群れ */
  greeted: WeakSet<Pod>;
  turns: WeakMap<Pod, number>;
  random: () => number;
}

export const createChorus = (seed: number): Chorus => ({
  rings: Array.from({ length: RING_POOL }, () => ({
    start: -Infinity,
    kind: 'distant',
    position: { x: 0, y: 0, z: 0 },
    length: 0,
    bearing: 0,
  })),
  sounds: [],
  pending: [],
  nextCall: 0,
  nextSong: 0,
  nextPlayerSong: 0,
  songs: 0,
  singing: new WeakMap(),
  calling: new WeakMap(),
  playerCallEnd: 0,
  playerSongEnd: 0,
  muted: false,
  greeted: new WeakSet(),
  turns: new WeakMap(),
  random: createRandom(seed),
});

const between = (chorus: Chorus, [low, high]: [number, number]) => low + chorus.random() * (high - low);

const voiceSeed = (npc: Npc) => Math.floor(npc.individual.pattern * 2 ** 30);

const voiceEnd = (herd: Herd, species: SpeciesId, kind: Sound['kind'], seed: number, variation?: number) =>
  herd.time + whaleCall(species, kind, seed, variation).duration;

const isSinging = (chorus: Chorus, herd: Herd, npc: Npc) => herd.time < (chorus.singing.get(npc) ?? 0);

const isCalling = (chorus: Chorus, herd: Herd, npc: Npc) => herd.time < (chorus.calling.get(npc) ?? 0);

/** ゲームの外にいる間も歌は鳴り進むので、その秒数ぶん早く歌い終える */
export function passSong(chorus: Chorus, seconds: number): void {
  chorus.playerSongEnd -= seconds;
}

/** 音を消すと鳴りかけの歌も止まるので、歌い終えた扱いにする */
export function muteChorus(chorus: Chorus, muted: boolean): void {
  chorus.muted = muted;
  if (muted) chorus.playerSongEnd = 0;
}

/** クジラを選び直したら、次のクジラはすぐ鳴ける */
export function hush(chorus: Chorus): void {
  chorus.playerCallEnd = chorus.playerSongEnd = 0;
}

const distanceTo = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

function addRing(chorus: Chorus, kind: RingKind, start: number, at: Vec3, length: number, follow?: Vec3, bearing = 0) {
  let ring = chorus.rings[0];
  for (const other of chorus.rings) if (other.start < ring.start) ring = other;
  Object.assign(ring, { start, kind, follow, length, bearing });
  ring.position.x = at.x;
  ring.position.y = at.y;
  ring.position.z = at.z;
}

const copy = ({ x, y, z }: Vec3): Vec3 => ({ x, y, z });

/** 聞こえる群れから、近い順に返事を予約する。同じ種の一番近い群れは必ず返す */
function invite(chorus: Chorus, herd: Herd, around: Surroundings): void {
  const { player } = around;
  const heard = herd.pods
    .map((pod) => {
      const npc = pod.whales[Math.floor(chorus.random() * pod.whales.length)];
      return { pod, npc, distance: distanceTo(npc.position, player) };
    })
    .filter(({ pod, distance }) => !pod.leaving && distance < VOICES[pod.species].range)
    .sort((a, b) => a.distance - b.distance);
  let answers = 0;
  let kin = false;
  for (const { pod, npc, distance } of heard) {
    const same = pod.species === player.species;
    const chance = same ? (kin ? MORE_ANSWERS_CHANCE : 1) : ANSWER_OTHER_CHANCE;
    if (answers >= MAX_ANSWERS || chorus.random() >= chance) continue;
    kin ||= same;
    answers++;
    const at = herd.time + between(chorus, VOICES[pod.species].think) + distance / SOUND_SPEED;
    chorus.pending.push({ at, npc, pod, toPlayer: true, kind: 'reply' });
  }
}

/** プレイヤーが鳴く。前の声からすぐは鳴かない */
export function callOut(chorus: Chorus, herd: Herd, around: Surroundings, seed: number): boolean {
  if (herd.time < Math.max(chorus.nextCall, chorus.playerSongEnd)) return false;
  chorus.nextCall = herd.time + PLAYER_CALL_INTERVAL;
  const { player } = around;
  chorus.playerCallEnd = voiceEnd(herd, player.species, 'call', seed);
  chorus.sounds.push({ species: player.species, kind: 'call', position: copy(player), seed, follow: player });
  addRing(chorus, 'call', herd.time, player, player.length, player);
  // 返事を待っている間の呼び直しで、返事を増やさない
  if (!chorus.pending.some((p) => p.toPlayer && !p.greeting && p.kind !== 'song')) invite(chorus, herd, around);
  return true;
}

/** 群れがプレイヤーを迎えたら、近くの 1 頭が短く鳴く */
function greet(chorus: Chorus, herd: Herd, around: Surroundings): void {
  for (const pod of herd.pods) {
    if (!pod.company) chorus.greeted.delete(pod);
    else if (!chorus.greeted.has(pod)) {
      chorus.greeted.add(pod);
      const [npc] = [...pod.whales].sort(
        (a, b) => distanceTo(a.position, around.player) - distanceTo(b.position, around.player),
      );
      const at = herd.time + between(chorus, VOICES[pod.species].think);
      chorus.pending.push({ at, npc, pod, toPlayer: true, kind: 'reply', greeting: true });
    }
  }
}

/** プレイヤーのザトウが長い歌を歌う。聞こえるザトウの群れは歌で応える */
export function singOut(chorus: Chorus, herd: Herd, around: Surroundings, seed: number): boolean {
  if (herd.time < Math.max(chorus.nextPlayerSong, chorus.playerCallEnd, chorus.playerSongEnd)) return false;
  chorus.nextPlayerSong = herd.time + PLAYER_SONG_INTERVAL;
  const { player } = around;
  const variation = chorus.songs++;
  chorus.playerSongEnd = chorus.muted ? 0 : voiceEnd(herd, 'humpback', 'song', seed, variation);
  chorus.sounds.push({ species: 'humpback', kind: 'song', position: copy(player), seed, follow: player, variation });
  addRing(chorus, 'call', herd.time, player, player.length, player);
  const heard = herd.pods
    .filter((pod) => pod.species === 'humpback' && !pod.leaving && distanceTo(pod.position, player) < VOICES.humpback.range)
    .sort((a, b) => distanceTo(a.position, player) - distanceTo(b.position, player));
  for (const pod of heard.slice(0, MAX_ANSWERS)) {
    const npc = pod.whales[Math.floor(chorus.random() * pod.whales.length)];
    const at = herd.time + between(chorus, [6, 12]) + distanceTo(npc.position, player) / SOUND_SPEED;
    chorus.pending.push({ at, npc, pod, toPlayer: true, kind: 'song' });
  }
  return true;
}

/** プレイヤーへの返事の輪と方向の弧を出し、同じ種なら群れを呼び寄せる */
function respond(chorus: Chorus, herd: Herd, around: Surroundings, { pod, greeting }: Pending, npc: Npc): void {
  const { player } = around;
  addRing(chorus, 'reply', herd.time, npc.position, npc.individual.length, npc.position);
  const bearing = Math.atan2(npc.position.z - player.z, npc.position.x - player.x);
  addRing(chorus, 'toward', herd.time, player, player.length, player, bearing);
  if (!greeting && pod.species === player.species) pod.drawnUntil = herd.time + DRAWN_SECONDS;
}

function utter(chorus: Chorus, herd: Herd, around: Surroundings, pending: Pending): void {
  const { pod, toPlayer, kind, greeting } = pending;
  const free = (whale: Npc) => !isSinging(chorus, herd, whale) && (kind !== 'song' || !isCalling(chorus, herd, whale));
  const npc = free(pending.npc) ? pending.npc : pod.whales.find(free);
  if (!npc) {
    // 歌っている最中は声を返せないので、先に輪と方向の弧、同じ種の群れの呼び寄せをして、声は歌い終えた 1 頭が後で返す
    if (toPlayer && kind === 'reply' && !greeting) {
      respond(chorus, herd, around, pending, pending.npc);
      replyLater(chorus, pod);
    } else if (pending.late) replyLater(chorus, pod);
    return;
  }
  const sound: Sound = { species: pod.species, kind, position: copy(npc.position), seed: voiceSeed(npc), follow: npc.position };
  if (kind === 'song') {
    sound.variation = chorus.songs++;
    chorus.singing.set(npc, voiceEnd(herd, pod.species, kind, sound.seed, sound.variation));
  } else {
    chorus.calling.set(npc, voiceEnd(herd, pod.species, kind, sound.seed));
  }
  chorus.sounds.push(sound);
  if (toPlayer) respond(chorus, herd, around, pending, npc);
  else addRing(chorus, 'distant', herd.time, npc.position, npc.individual.length, npc.position);
}

function replyLater(chorus: Chorus, pod: Pod): void {
  if (chorus.pending.some((p) => p.late && p.pod === pod)) return;
  const end = (npc: Npc) => chorus.singing.get(npc) ?? 0;
  const npc = pod.whales.reduce((soonest, other) => (end(other) < end(soonest) ? other : soonest));
  const at = end(npc) + between(chorus, VOICES[pod.species].think);
  // greeting にすると、呼び直しを止めず、群れを呼び寄せ直しもしない
  chorus.pending.push({ at, npc, pod, toPlayer: true, kind: 'reply', greeting: true, late: true });
}

function sing(chorus: Chorus, herd: Herd, npc: Npc): void {
  chorus.nextSong = herd.time + SONG_REST + chorus.random() * SONG_REST;
  const seed = voiceSeed(npc);
  const variation = chorus.songs++;
  chorus.singing.set(npc, voiceEnd(herd, 'humpback', 'song', seed, variation));
  chorus.sounds.push({ species: 'humpback', kind: 'song', position: copy(npc.position), seed, follow: npc.position, variation });
  addRing(chorus, 'distant', herd.time, npc.position, npc.individual.length, npc.position);
}

/** 聞こえる距離の群れは、ときどき鳴いて仲間が返す */
function converse(chorus: Chorus, herd: Herd, around: Surroundings): void {
  for (const pod of herd.pods) {
    const { every, think, range } = VOICES[pod.species];
    let next = chorus.turns.get(pod);
    if (next === undefined) chorus.turns.set(pod, (next = herd.time + chorus.random() * every[1]));
    if (herd.time < next) continue;
    chorus.turns.set(pod, herd.time + between(chorus, every));
    if (pod.leaving || distanceTo(pod.position, around.player) > range) continue;
    const caller = pod.whales[Math.floor(chorus.random() * pod.whales.length)];
    if (isSinging(chorus, herd, caller)) continue;
    const maySing = pod.species === 'humpback' && herd.time >= chorus.nextSong && !isCalling(chorus, herd, caller);
    if (maySing && chorus.random() < SONG_CHANCE) {
      sing(chorus, herd, caller);
      continue;
    }
    utter(chorus, herd, around, { at: herd.time, npc: caller, pod, toPlayer: false, kind: 'call' });
    const other = herd.pods
      .filter((p) => !p.leaving && p.species === pod.species && distanceTo(p.position, pod.position) < range)
      .flatMap((p) => p.whales.map((npc) => ({ npc, pod: p })))
      .filter(({ npc }) => npc !== caller);
    if (other.length === 0 || chorus.random() >= 0.6) continue;
    const answer = other[Math.floor(chorus.random() * other.length)];
    const at = herd.time + between(chorus, think) + distanceTo(caller.position, answer.npc.position) / SOUND_SPEED;
    chorus.pending.push({ at, ...answer, toPlayer: false, kind: 'reply' });
  }
}

export function stepChorus(chorus: Chorus, herd: Herd, around: Surroundings, dt: number): void {
  if (dt <= 0) return;
  for (let i = chorus.pending.length - 1; i >= 0; i--) {
    const pending = chorus.pending[i];
    if (herd.time < pending.at) continue;
    chorus.pending.splice(i, 1);
    const { pod, late } = pending;
    // 歌の長さだけ待つ間に、声が届かない所まで離れていることがある
    if (late && distanceTo(pending.npc.position, around.player) > VOICES[pod.species].range) continue;
    if (herd.pods.includes(pod) && !pod.leaving) utter(chorus, herd, around, pending);
  }
  greet(chorus, herd, around);
  converse(chorus, herd, around);
  for (const ring of chorus.rings) {
    if (!ring.follow || herd.time - ring.start >= RING_LIFE) continue;
    ring.position.x = ring.follow.x;
    ring.position.y = ring.follow.y;
    ring.position.z = ring.follow.z;
  }
}
