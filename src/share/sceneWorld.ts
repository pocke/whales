import type { StyleId } from '../render/style';
import { FLOOR_CLEARANCE } from '../sim/flight';
import { clearanceOver } from '../sim/water';
import { individualOf } from '../whale/individual';
import type { Terrain } from '../sim/terrain';
import type { Start } from '../sim/terrainStart';
import type { World } from '../sim/world';
import type { Choice } from '../whale/choice';
import type { Scene } from './scene';

export function sceneOf(
  { whale, origin, clock }: World,
  world: number,
  style: StyleId,
  { species, seed }: Choice,
): Scene {
  const { x, y, z } = whale.position;
  return { world, x: origin.x + x, y, z: origin.z + z, yaw: whale.yaw, hour: clock.hour, style, species, seed };
}

export function sceneStart({ x, y, z, yaw, species, seed }: Scene, terrain: Terrain): Start {
  const ground = terrain.height(x, z);
  const clearance = clearanceOver(ground, FLOOR_CLEARANCE, individualOf(species, seed).length);
  return { x, z, yaw, altitude: Math.max(y, ground + clearance) };
}
