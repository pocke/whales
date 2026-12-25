import type { StyleId } from '../render/style';
import { FLOOR_CLEARANCE } from '../sim/flight';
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

export function sceneStart({ x, y, z, yaw }: Scene, terrain: Terrain): Start {
  return { x, z, yaw, altitude: Math.max(y, terrain.height(x, z) + FLOOR_CLEARANCE) };
}
