import * as THREE from 'three';
import type { Abilities } from '../sim/ability';
import type { WaterStage } from '../sim/waterStage';
import type { Chorus } from '../sim/chorus';
import { PLAYER_BODY } from '../sim/gesture';
import type { Herd, Npc } from '../sim/herd';
import type { World } from '../sim/world';
import type { Individual } from '../whale/individual';
import { SPECIES } from '../whale/species';
import type { WhaleMeshes } from '../whale/loadMesh';
import { createAbilityFx } from './abilityFx';
import { createStreaks } from './streaks';
import { createClouds } from './clouds';
import { createForest, type Body } from './forest';
import { createGouache } from './gouache';
import { createRestingWhales } from './restingWhales';
import { createSleep, type Sleep } from '../sim/sleep';
import type { SwapMember } from '../sim/swap';
import { createLighting } from './material';
import { createRings, ringsWithoutPlayer } from './rings';
import { createRiftClip } from './riftClip';
import { createSky } from './sky';
import { createRealisticSplash } from './realisticSplash';
import { createSplash } from './splash';
import { createSpouts } from './spouts';
import type { StyleId } from './style';
import { createTerrainView } from './terrain';
import type { TerrainSource } from './terrainSource';
import { createUnderwater } from './underwater';
import { createWildlife, type Wildlife } from '../sim/wildlife';
import { createWatercolor } from './watercolor';
import { createWildlifeView } from './wildlife';
import { QUALITY, type CurrentQuality } from '../settings/quality';
import { createInstance, createWhaleView, writeNpc, writePlayer, writeSwimmer, type WhaleInstance } from './whale';

export function createPictureBook(
  player: () => Individual,
  meshes: WhaleMeshes,
  terrainSource: TerrainSource,
  style: StyleId,
  water: WaterStage,
  chorus: Chorus,
  abilities: Abilities,
  hidesPlayer: () => boolean = () => false,
  sleep: Sleep = createSleep(),
  wildlife: Wildlife = createWildlife(0),
  quality: CurrentQuality = () => QUALITY.high,
  /** 選択画面で出入りするクジラ。null でなければ、自分のクジラの代わりに描く */
  swimmers: () => readonly SwapMember[] | null = () => null,
) {
  const scene = new THREE.Scene();
  const clip = createRiftClip();
  const lighting = { ...createLighting(style), ...clip };
  const gouache = style === 'pictureBook' ? createGouache(quality, lighting.waterLevel, lighting.waveReach) : null;
  const whales = createWhaleView(lighting, style, meshes);
  const spouts = createSpouts(lighting, style);
  const rings = createRings(lighting, style);
  const fx = createAbilityFx(lighting, style, abilities);
  const terrain = createTerrainView(lighting, style, terrainSource, quality);
  const forest = createForest(lighting, style, terrainSource, quality);
  const sky = createSky(lighting, style);
  const clouds = createClouds(lighting, style, sky.overlay);
  const underwater = createUnderwater(lighting, style, water.items, () => quality().seabed, () => quality().light);
  const splash =
    style === 'realistic'
      ? createRealisticSplash(lighting, style, water.fx, quality)
      : createSplash(lighting, style, water.fx);
  const creatures = createWildlifeView(lighting, style, wildlife, quality);
  const streaks = createStreaks(lighting, style);
  /** 裂け目の面で切って描く物。裂け目の奥にある分は、窓の外からも見える */
  const clipped = new THREE.Group().add(whales.object, spouts.object, splash.object, rings.object, fx.object, creatures.object, streaks.object);
  scene.add(sky.object, terrain.object, forest.object, underwater.object, clouds.object, clipped);

  const watercolor = style === 'watercolor' ? createWatercolor(quality) : null;
  const own = createInstance(player());
  const rest = createRestingWhales(sleep);
  const instances = new WeakMap<Npc | SwapMember, WhaleInstance>();
  const list: WhaleInstance[] = [];
  const bodies: Body[] = [];
  return {
    scene,
    clip,
    clipped,
    tonemap: style === 'realistic',
    settleFrames: clouds.settleFrames,
    prepare(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera) {
      sky.prepare(renderer, camera);
      terrain.prepare(renderer);
      clouds.prepare(renderer, camera);
      underwater.prepare(camera);
    },
    composite: gouache ?? watercolor?.composite ?? clouds.composite,
    release() {
      gouache?.release();
      watercolor?.release();
      clouds.release?.();
    },
    restart: clouds.restart,
    passes: () => [
      ...sky.passes(),
      ...terrain.passes(),
      ...(clouds.passes?.() ?? []),
      ...(watercolor?.passes() ?? []),
      ...(gouache?.passes() ?? []),
    ],
    async warmUp(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera) {
      await watercolor?.warmUp(renderer);
      await clouds.warmUp?.(renderer, camera);
    },
    warmUpTargets: () =>
      whales
        .warmUpTargets()
        .add(
          spouts.warmUpTarget(),
          rings.warmUpTarget(),
          ...splash.warmUpTargets(),
          ...creatures.warmUpTargets(),
          fx.warmUpTarget(),
          streaks.warmUpTarget(),
          ...underwater.warmUpTargets(),
          ...sky.warmUpTargets(),
          ...terrain.warmUpTargets(),
          ...forest.warmUpTargets(),
        ),
    whales,
    preload: () => whales.preload(),
    update(state: World, herd: Herd, camera: THREE.Camera) {
      own.individual = player();
      let count = 0;
      const cast = swimmers();
      for (const member of cast ?? []) {
        let instance = instances.get(member);
        if (!instance) instances.set(member, (instance = createInstance(member.individual)));
        list[count++] = writeSwimmer(instance, member, state.whale);
      }
      // 選択画面では特技の時間が止まっていて、fx.pose が roll を毎フレーム足し込むので、当てない
      if (!cast && !hidesPlayer()) {
        list[count++] = writePlayer(own, state.whale);
        fx.pose(PLAYER_BODY, own, herd.time);
      }
      fx.update(own, herd.time, state);
      streaks.draw(hidesPlayer() ? null : state.whale, own.individual.length, state.time);
      for (const pod of herd.pods) {
        for (const npc of pod.whales) {
          let instance = instances.get(npc);
          if (!instance) instances.set(npc, (instance = createInstance(npc.individual)));
          list[count++] = writeNpc(instance, npc, state.origin);
          fx.pose(npc, instance, herd.time);
        }
      }
      list.length = count;
      rest(list, own);
      whales.draw(list, camera.position, camera);
      spouts.draw(herd.spouts, herd.time, state.origin);
      // 波の高さは地形の更新で画風ごとに切り替わるので、水面を見る splash と underwater より先に呼ぶ
      terrain.update(state);
      splash.draw(state.origin, state.time, camera.position);
      creatures.draw(state.origin, state.time);
      underwater.update(state, camera);
      rings.draw(hidesPlayer() ? ringsWithoutPlayer(chorus.rings) : chorus.rings, herd.time, state.origin, camera.position);
      bodies.length = list.length;
      list.forEach((whale, i) => {
        const body = (bodies[i] ??= { position: whale.position, length: 0 });
        body.position = whale.position;
        body.length = SPECIES[whale.individual.species].length;
      });
      forest.update(state, camera, bodies);
      sky.update(state, herd);
      clouds.update(state);
      watercolor?.update(state, list, own);
      gouache?.update(state, list, own);
    },
  };
}
