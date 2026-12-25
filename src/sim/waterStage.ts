import type { SpeciesId } from '../whale/species';
import type { FloorHeight, Vec3 } from './flight';
import type { Herd, Npc } from './herd';
import { createWaterFx, stepWaterFx, type Body } from './waterFx';
import type { World } from './world';

/** 音を大きい方にする水しぶきの強さ */
const LOUD = 0.55;
/** プレイヤーの体の番号。群れのクジラは 0 以上 */
const PLAYER = -1;

export interface WaterSound {
  name: 'dive' | 'breach';
  position: Vec3;
  seed: number;
  species?: SpeciesId;
}

/** seabed は地面の高さ。海の上では海底を返す */
export const createWaterStage = (seabed: FloorHeight = () => -100) => ({ fx: createWaterFx(), seabed, sounds: 0 });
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
    },
  ];
  const species = new Map<number, SpeciesId>();
  for (const pod of herd.pods) {
    for (const npc of pod.whales) {
      species.set(npc.id, npc.individual.species);
      const { x, y, z } = npc.position;
      bodies.push({ id: npc.id, x, y, z, vy: npcVertical(npc), length: npc.individual.length });
    }
  }
  return stepWaterFx(stage.fx, bodies, dt).map(({ id, strength, x, z }) => ({
    name: strength >= LOUD ? 'breach' : 'dive',
    position: { x, y: 0, z },
    seed: stage.sounds++,
    species: species.get(id),
  }));
}
