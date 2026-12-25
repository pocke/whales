import type { SpeciesId } from '../whale/species';
import { bodyPitch, type FloorHeight, type Vec3 } from './flight';
import type { Herd, Npc } from './herd';
import { createSeabed } from './seabed';
import { createWaterFx, stepWaterFx, type Body } from './waterFx';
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
});
export type WaterStage = ReturnType<typeof createWaterStage>;

const npcVertical = (npc: Npc) =>
  npc.behavior.kind === 'leap' && npc.behavior.phase === 'air' ? npc.behavior.vy : npc.speed * Math.sin(npc.pitch);

/** 水面を横切ったクジラのしぶきを進め、鳴らす音を返す */
export function stepWaterStage(stage: WaterStage, world: World, herd: Herd, playerLength: number, dt: number): WaterSound[] {
  const { whale, origin } = world;
  whale.bodyLength = playerLength;
  herd.seabed = stage.seabed;
  const bodies: Body[] = [
    {
      id: PLAYER,
      x: whale.position.x + origin.x,
      y: whale.position.y,
      z: whale.position.z + origin.z,
      vy: whale.verticalSpeed,
      length: playerLength,
      yaw: whale.yaw,
      pitch: bodyPitch(whale),
      speed: whale.speed,
    },
  ];
  const species = new Map<number, SpeciesId>();
  for (const pod of herd.pods) {
    for (const npc of pod.whales) {
      species.set(npc.id, npc.individual.species);
      const { x, y, z } = npc.position;
      const { yaw, pitch, speed, opacity } = npc;
      bodies.push({ id: npc.id, x, y, z, vy: npcVertical(npc), length: npc.individual.length, yaw, pitch, speed, opacity });
    }
  }
  return stepWaterFx(stage.fx, bodies, dt).map(({ id, kind, x, z }) => ({
    name: kind === 'enter' ? 'dive' : 'breach',
    position: { x, y: 0, z },
    seed: stage.sounds++,
    species: species.get(id),
  }));
}
