import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { waveHeight } from '../sim/terrainWaves';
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

  it('thins out all but the most prominent splashes, which would cover one another', () => {
    const billows = (times: number) => {
      const fx = createWaterFx();
      enter(fx, times);
      fx.collars.length = 0;
      fx.time += 1;
      const splash = make(fx);
      splash.draw(origin, 0, eye);
      return meshes(splash)[1]!.geometry.instanceCount;
    };
    expect(billows(6)).toBeLessThan(billows(1) * 4);
  });

  it('keeps the role of a droplet whatever the number of droplets drawn', () => {
    const droplets = meshes(make())[2]!.material as THREE.ShaderMaterial;
    expect(droplets.uniforms).not.toHaveProperty('droplets');
  });

  it('keeps the sheet of the nearest splash when many come in quick succession', () => {
    const fx = createWaterFx();
    const splash = make(fx);
    for (let id = 0; id < 12; id++) {
      const body = (y: number): Body => ({ id, x: 1100, y, z: -2400 + id * 34, vy: -12, length: 14, yaw: 0, pitch: -0.8, speed: 8 });
      stepWaterFx(fx, [body(1)], 0.02);
      stepWaterFx(fx, [body(-1)], 0.02);
      splash.draw(origin, 0, eye);
    }
    const [sheet] = meshes(splash);
    const place = sheet!.geometry.getAttribute('iPlace');
    const zs = Array.from({ length: sheet!.geometry.instanceCount }, (_, i) => place.getZ(i));
    expect(Math.max(...zs)).toBe(-2400 + 11 * 34 - origin.z);
  });

  it('stands the sheets on the wave where the body went in', () => {
    const fx = createWaterFx();
    enter(fx, 1);
    const splash = make(fx);
    splash.draw(origin, 7, eye);
    const [sheet] = meshes(splash);
    const height = waveHeight(1100, -2000, 7);
    expect(Math.abs(height)).toBeGreaterThan(0.01);
    expect(sheet!.geometry.getAttribute('iPlace').getY(0)).toBeCloseTo(height);
  });

  it('draws at most four splashes, the most prominent ones, relative to the origin', () => {
    const fx = createWaterFx();
    enter(fx, 9);
    // 経った時間をそろえて、遠さだけで順位が決まるようにする
    for (const s of fx.splashes) if (s.start >= 0) s.start = fx.time;
    const splash = make(fx);
    splash.draw(origin, 0, eye);
    const [sheet] = meshes(splash);
    const place = sheet!.geometry.getAttribute('iPlace');
    const xs = Array.from({ length: sheet!.geometry.instanceCount }, (_, i) => place.getX(i));
    // 後から入ったクジラほど目から遠い
    expect(xs.sort((a, b) => a - b)).toEqual([0, 1, 2, 3].map((id) => 1100 + id - origin.x));
  });

  it('keeps all billows of a near splash when small ones happen far away', () => {
    const near = (extra: number) => {
      const fx = createWaterFx();
      enter(fx, 1);
      fx.time += 1;
      for (let id = 1; id <= extra; id++) {
        const body = (y: number): Body => ({ id, x: 1100 + id * 300, y, z: -2000, vy: -2, length: 5, yaw: 0, pitch: -0.3, speed: 3 });
        stepWaterFx(fx, [body(1)], 0.001);
        stepWaterFx(fx, [body(-1)], 0.001);
      }
      fx.collars.length = 0;
      fx.splashes[0]!.start = fx.time - 1;
      const splash = make(fx);
      splash.draw(origin, 0, eye);
      const look = meshes(splash)[1]!.geometry.getAttribute('iPlace');
      return Array.from({ length: meshes(splash)[1]!.geometry.instanceCount }, (_, i) => look.getX(i)).filter((x) => x < 1100 + 150 - origin.x).length;
    };
    expect(near(5)).toBe(near(0));
  });

  it('thins out little by little while the quality is lowered, and comes back', () => {
    const fx = createWaterFx();
    enter(fx, 1);
    fx.time += 1;
    fx.wet.push({ x: 1100, y: 5, z: -2000, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, length: 14, amount: 1, show: 1, since: 1 });
    let detail = 1;
    const splash = createRealisticSplash(createLighting('realistic'), 'realistic', fx, () => ({ detail }));
    const drawn = (seconds: number) => {
      fx.time += seconds;
      // しぶきの経った時間は変えずに、時計だけ進める
      for (const s of fx.splashes) if (s.start >= 0) s.start = fx.time - 1;
      splash.draw(origin, 0, eye);
      const [sheet, puffs, droplets, , stream] = meshes(splash);
      const count = (mesh: ReturnType<typeof meshes>[number]) => Math.min(mesh.geometry.drawRange.count, mesh.geometry.index!.count);
      return [count(sheet!), puffs!.geometry.instanceCount, count(droplets!), count(stream!)];
    };
    const whole = drawn(0);

    detail = 0.4;
    const [, puffsSoon, dropsSoon, streamSoon] = drawn(0.1);
    for (const [soon, all] of [[puffsSoon, whole[1]], [dropsSoon, whole[2]], [streamSoon, whole[3]]]) {
      expect(soon).toBeGreaterThan(all! * 0.7);
      expect(soon).toBeLessThan(all!);
    }
    const low = drawn(1);
    low.forEach((value, i) => expect(value).toBeLessThan(whole[i]! * 0.65));

    detail = 1;
    expect(drawn(1)).toEqual(whole);
  });
});
