import { describe, expect, it } from 'vitest';
import { growGrass, growTrees, GRASS_STRIDE, TREE_CELL, TREE_KINDS, TREE_STRIDE } from './forest';
import { createTerrain, type Terrain } from './terrain';
import { buildDetail, DETAIL_SIZE } from './terrainDetail';

/** 模様のノイズは、どこも真ん中の値 */
const flatDetail = new Uint8Array(DETAIL_SIZE * DETAIL_SIZE * 4).fill(128);
const land = (height: (x: number, z: number) => number, moisture = 0.75): Terrain => ({ seed: 1, height, moisture: () => moisture });

function rows(data: Float32Array, stride = TREE_STRIDE) {
  return Array.from({ length: data.length / stride }, (_, i) => {
    const [x, z, y, yLow, height, kind, tint, rank] = data.subarray(i * stride, (i + 1) * stride);
    return { x: x!, z: z!, y: y!, yLow: yLow!, height: height!, kind: TREE_KINDS[kind!]!, tint: tint!, rank: rank! };
  });
}
const trees = (terrain: Terrain, i = 0, j = 0) => rows(growTrees(terrain, flatDetail, i, j));

describe('growTrees', () => {
  it('grows the same trees every time for a terrain', () => {
    const detail = buildDetail();
    expect(growTrees(createTerrain(7), detail, 3, -2)).toEqual(growTrees(createTerrain(7), detail, 3, -2));
  });

  it('fills a moist lowland with trees and leaves glades', () => {
    const found = trees(land(() => 100));
    // 10m おきに 1 本なら 625 本
    expect(found.length).toBeGreaterThan(330);
    expect(found.length).toBeLessThan(580);
    for (const tree of found) {
      expect(tree.x).toBeGreaterThanOrEqual(0);
      expect(tree.x).toBeLessThan(TREE_CELL);
    }
  });

  it('keeps each tree at a height which fits its kind', () => {
    const ranges = { conifer: [11, 20], broadleaf: [8, 17], shrub: [2.5, 5.5], beach: [7, 14] } as const;
    for (const ground of [18, 100, 400]) {
      for (const { kind, height } of trees(land(() => ground))) {
        expect(height).toBeGreaterThanOrEqual(ranges[kind][0]);
        expect(height).toBeLessThanOrEqual(ranges[kind][1]);
      }
    }
  });

  it('grows only a few trees on dry grassland', () => {
    expect(trees(land(() => 100, 0.25)).length).toBeLessThan(50);
  });

  it('grows nothing under water, on rock faces or above the tree line', () => {
    expect(trees(land(() => -20))).toEqual([]);
    expect(trees(land(() => 2))).toEqual([]);
    expect(trees(land((x) => 100 + x * 1.5))).toEqual([]);
    expect(trees(land(() => 900))).toEqual([]);
  });

  it.each([4, 5, 7, 10, 12, 14])('grows nothing on the sand %d m above the sea, whatever the moisture', (ground) => {
    for (const moisture of [0.25, 0.75]) {
      for (let i = 0; i < 4; i++) expect(trees(land(() => ground, moisture), i)).toEqual([]);
    }
  });

  it('grows nothing on a low poly face which is sand at its centre', () => {
    // 1 辺 128m の三角形 (0,0)-(128,0)-(0,128) の中心は砂の高さで、東の角だけが草地の高さ
    const slope = land((x) => 6 + x * 0.12);
    const onFace = trees(slope).filter((tree) => tree.x + tree.z < 128);
    expect(onFace).toEqual([]);
    expect(trees(slope).length).toBeGreaterThan(50);
  });

  it('grows shore pines on the grass next to the sand, and not farther inland', () => {
    const pines = (ground: number) =>
      [0, 1, 2, 3].flatMap((i) => trees(land(() => ground, 0.25), i)).filter((tree) => tree.kind === 'beach').length;
    expect(pines(18)).toBeGreaterThan(20);
    expect(pines(30)).toBe(0);
  });

  it('stands on the triangles which the terrain mesh draws', () => {
    // 16m の格子点の間だけがふくらむ地面。描く面は格子点を結ぶので、ふくらみは出ない
    const bumpy = land((x, z) => 100 + Math.abs(Math.sin((x / 16) * Math.PI)) * 3 + z * 0.01);
    for (const tree of trees(bumpy)) expect(tree.y).toBeCloseTo(100 + tree.z * 0.01, 2);
  });
});

describe('growGrass', () => {
  it('grows tufts on open grassland but not on the beach or under water', () => {
    const count = (ground: number) => growGrass(land(() => ground, 0.25), flatDetail, 0, 0).length / GRASS_STRIDE;
    expect(count(100)).toBeGreaterThan(40);
    expect(count(4)).toBe(0);
    expect(count(-10)).toBe(0);
  });
});
