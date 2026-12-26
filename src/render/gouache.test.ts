import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createGouache, createPaintShift, paintPixels } from './gouache';

const SIZE = 256;
const pixels = paintPixels(SIZE, 1);
const at = (x: number, y: number, channel: number) => pixels[(y * SIZE + x) * 4 + channel];
/** 隣り合う列 (column) か行の差の平均 */
const step = (channel: number, column: boolean, i: number, next: number) => {
  let sum = 0;
  for (let j = 0; j < SIZE; j++) sum += Math.abs(column ? at(i, j, channel) - at(next, j, channel) : at(j, i, channel) - at(j, next, channel));
  return sum / SIZE;
};

describe('絵の具と紙の模様', () => {
  it('繰り返して敷いても、継ぎ目が段にならない', () => {
    for (let channel = 0; channel < 4; channel++) {
      for (const column of [true, false]) {
        let inside = 0;
        for (let i = 0; i < SIZE - 1; i++) inside = Math.max(inside, step(channel, column, i, i + 1));
        expect(step(channel, column, SIZE - 1, 0)).toBeLessThanOrEqual(inside);
      }
    }
  });

  it('明るい筆跡の値があふれて、黒い点にならない', () => {
    let darkest = 255;
    for (let i = 0; i < SIZE * SIZE; i++) darkest = Math.min(darkest, pixels[i * 4], pixels[i * 4 + 1]);
    expect(darkest).toBeGreaterThanOrEqual(15);
  });

  it('明暗は中央に寄り、重ねても画面の明るさが変わらない', () => {
    for (let channel = 0; channel < 4; channel++) {
      let sum = 0;
      for (let i = 0; i < SIZE * SIZE; i++) sum += pixels[i * 4 + channel];
      expect(sum / (SIZE * SIZE)).toBeGreaterThan(112);
      expect(sum / (SIZE * SIZE)).toBeLessThan(144);
    }
  });
});

describe('模様のずらし', () => {
  const forward = (yaw: number, pitch: number) => ({ x: Math.cos(pitch) * Math.cos(yaw), y: Math.sin(pitch), z: Math.cos(pitch) * Math.sin(yaw) });
  const FOCAL = 700;
  const moved = (from: [number, number], to: [number, number], focal = [FOCAL, FOCAL]) => {
    const shift = createPaintShift();
    const before = { ...shift(forward(...from), focal[0]) };
    const after = shift(forward(...to), focal[1]);
    return { x: after.x - before.x, y: after.y - before.y };
  };

  it('右を向いた分だけ横へずらす', () => {
    expect(moved([1, 0], [1.01, 0]).x).toBeCloseTo(7, 1);
  });

  it('上を向くと景色は画面の下へ動くので、模様の座標は上へずらす', () => {
    expect(moved([1, 0], [1, 0.01]).y).toBeCloseTo(7, 1);
  });

  it('真後ろの方位をまたいでも飛ばない', () => {
    expect(moved([Math.PI - 0.005, 0], [-Math.PI + 0.005, 0]).x).toBeCloseTo(7, 1);
  });

  it('向きが同じなら、ズームを変えても動かない', () => {
    const d = moved([3, 0.2], [3, 0.2], [FOCAL, FOCAL * 1.5]);
    expect(d.x).toBeCloseTo(0, 6);
    expect(d.y).toBeCloseTo(0, 6);
  });
});

describe('軽い版', () => {
  it('品質の切り替えを毎回読み、同じシェーダーのまま uniform で切り替える', () => {
    let light = false;
    const composite = createGouache(() => ({ light }));
    const drawn: THREE.ShaderMaterial[] = [];
    const flags: boolean[] = [];
    const renderer = {
      setRenderTarget() {},
      render(scene: THREE.Scene) {
        const material = (scene.children[0] as THREE.Mesh).material as THREE.ShaderMaterial;
        drawn.push(material);
        flags.push(material.uniforms.light!.value);
      },
    } as unknown as THREE.WebGLRenderer;
    const source = new THREE.WebGLRenderTarget(4, 4);
    for (const value of [false, true, false]) {
      light = value;
      composite(renderer, new THREE.PerspectiveCamera(), source);
    }
    expect(flags).toEqual([false, true, false]);
    expect(new Set(drawn).size).toBe(1);
  });
});
