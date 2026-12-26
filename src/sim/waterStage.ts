import type { SpeciesId } from '../whale/species';
import { bodyPitch, dragAt, type Controls, type FloorHeight, type Vec3, type WhaleState } from './flight';
import { PLAYER_BODY, poseAt, type Gestures } from './gesture';
import type { Herd, Npc } from './herd';
import { createSeabed } from './seabed';
import { createSeaMoves, stepNpcMoves, stepSeaMoves } from './seaGestures';
import { createWaterFx, dripFrom, stepWaterFx, type Body } from './waterFx';
import type { World } from './world';

/** プレイヤーの体の番号。群れのクジラは 0 以上 */
const PLAYER = -1;

export interface WaterSound {
  name: 'dive' | 'breach';
  position: Vec3;
  seed: number;
  species?: SpeciesId;
}

/** seabed は地面の高さ。海の上では海底を返す */
export const createWaterStage = (seabed: FloorHeight = () => -100) => ({
  fx: createWaterFx(),
  seabed,
  /** 海底に置く物。画風をまたいで使い回す */
  items: createSeabed(seabed),
  sounds: 0,
  moves: createSeaMoves(),
  nextFlukeDrip: 0,
});
export type WaterStage = ReturnType<typeof createWaterStage>;

/** マッコウは四角い頭の上の角が、鼻先より上にある */
const BROW: Partial<Record<SpeciesId, number>> = { sperm: 0.055 };

const npcVertical = (npc: Npc) =>
  npc.behavior.kind === 'leap' && npc.behavior.phase === 'air' ? npc.behavior.vy : npc.speed * Math.sin(npc.pitch);

/** 仕草の分だけ、描かれる体に合わせてずらす */
function posed(gestures: Gestures, key: object, time: number, body: Body): Body {
  const { pitch, yaw, up } = poseAt(gestures, key, time);
  return { ...body, y: body.y + up, pitch: body.pitch + pitch, yaw: body.yaw + yaw };
}

/** 尾を上げて潜る間、水から出た尾びれは滴を落とし続ける */
function dripFlukes(stage: WaterStage, body: Body, time: number) {
  if (stage.moves.held?.kind !== 'fluke' || time < stage.nextFlukeDrip) return;
  const half = body.length / 2;
  const y = body.y - Math.sin(body.pitch) * half;
  if (y < 1) return;
  stage.nextFlukeDrip = time + 0.2;
  const back = Math.cos(body.pitch) * half;
  dripFrom(stage.fx, body.x - Math.cos(body.yaw) * back, y, body.z - Math.sin(body.yaw) * back, body.length * 0.4);
}

/** 抵抗が掛かるのは泳いで進む分だけで、上昇の操作で浮く速さは水中でも変わらない */
const clearRise = ({ verticalSpeed, speed, pitch, dash, position }: WhaleState) =>
  verticalSpeed + speed * Math.sin(pitch) * (dragAt(0, dash) - dragAt(position.y, dash));

/**
 * 仕草と、水面を横切ったクジラのしぶきを進め、鳴らす音を返す。stepWorld の後に呼ぶ。
 * gestures は描画が体に反映している物を渡す
 */
export function stepWaterStage(
  stage: WaterStage,
  world: World,
  herd: Herd,
  playerLength: number,
  dt: number,
  controls: Readonly<Controls> | null,
  gestures: Gestures,
  playerSpecies?: SpeciesId,
): WaterSound[] {
  const { whale, origin } = world;
  whale.bodyLength = playerLength;
  herd.seabed = stage.seabed;
  const ground: FloorHeight = (x, z) => stage.seabed(x + origin.x, z + origin.z);
  stepSeaMoves(stage.moves, gestures, world, controls, { dt, time: herd.time, length: playerLength, ground, nudge: herd.nudge });
  const player = { x: whale.position.x + origin.x, y: whale.position.y, z: whale.position.z + origin.z };
  stepNpcMoves(gestures, herd.pods, player, herd.time, dt);
  const bodies: Body[] = [
    posed(gestures, PLAYER_BODY, herd.time, {
      id: PLAYER,
      x: whale.position.x + origin.x,
      y: whale.position.y,
      z: whale.position.z + origin.z,
      vy: whale.verticalSpeed,
      length: playerLength,
      yaw: whale.yaw,
      pitch: bodyPitch(whale),
      speed: whale.speed,
      brow: playerSpecies && BROW[playerSpecies],
      clearVy: whale.leap ? undefined : clearRise(whale),
    }),
  ];
  dripFlukes(stage, bodies[0], herd.time);
  const species = new Map<number, SpeciesId>();
  for (const pod of herd.pods) {
    for (const npc of pod.whales) {
      species.set(npc.id, npc.individual.species);
      const { x, y, z } = npc.position;
      const { yaw, pitch, speed, opacity } = npc;
      bodies.push(posed(gestures, npc, herd.time, { id: npc.id, x, y, z, vy: npcVertical(npc), length: npc.individual.length, yaw, pitch, speed, opacity, brow: BROW[npc.individual.species] }));
    }
  }
  return stepWaterFx(stage.fx, bodies, dt).map(({ id, kind, x, z }) => ({
    name: kind === 'enter' ? 'dive' : 'breach',
    position: { x, y: 0, z },
    seed: stage.sounds++,
    species: species.get(id),
  }));
}
