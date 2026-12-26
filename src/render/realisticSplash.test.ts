import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createWaterFx, stepWaterFx, type Body, type WaterFx } from '../sim/waterFx';
import { createLighting } from './material';
import { createRealisticSplash } from './realisticSplash';

const make = (fx: WaterFx = createWaterFx()) => createRealisticSplash(createLighting('realistic'), 'realistic', fx);
const eye = { x: 0, y: 5, z: 40 };
const origin = { x: 1024, z: -2048 };

const meshes = (splash: ReturnType<typeof make>) => splash.object.children as THREE.Mesh<THREE.InstancedBufferGeometry>[];

/** 1 回ごとに別のクジラが、順に水へ入る */
function enter(fx: WaterFx, times: number) {
  for (let id = 0; id < times; id++) {
    const body = (y: number): Body => ({ id, x: 1100 + id, y, z: -2000, vy: -12, length: 14, yaw: 0, pitch: -0.8, speed: 8 });
    stepWaterFx(fx, [body(1)], 0.2);
    stepWaterFx(fx, [body(-1)], 0.2);
  }
}

describe('createRealisticSplash', () => {
  it('gives only meshes to warm up, which the rift disposes of one by one', () => {
    for (const sample of make().warmUpTargets()) expect(sample).toHaveProperty('geometry');
  });

  it('draws nothing while no water is splashing', () => {
    const splash = make();
    splash.draw(origin, 0, eye);
    expect(meshes(splash).filter((mesh) => mesh.visible)).toEqual([]);
  });

  it('keeps the newest splashes when there are too many, relative to the origin', () => {
    const fx = createWaterFx();
    enter(fx, 9);
    const splash = make(fx);
    splash.draw(origin, 0, eye);
    const [sheet] = meshes(splash);
    const place = sheet!.geometry.getAttribute('iPlace');
    const xs = Array.from({ length: sheet!.geometry.instanceCount }, (_, i) => place.getX(i));
    expect(xs.length).toBeLessThan(9);
    expect(Math.max(...xs)).toBe(1108 - origin.x);
    expect(Math.min(...xs)).toBe(1109 - xs.length - origin.x);
  });
});
