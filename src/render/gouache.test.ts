import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { crestHeight, WAVES } from '../sim/terrainWaves';
import { createGouache, paintPixels, WATER_BAND } from './gouache';
import { SEE_THROUGH_LEVEL } from './seeThrough';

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
    expect(flags).toEqual([false, false, true, true, false, false]);
    expect(new Set(drawn).size).toBe(2);
  });
});

describe('下地の面', () => {
  const draw = (width: number, height: number) => {
    const composite = createGouache();
    const targets: THREE.WebGLRenderTarget[] = [];
    const renderer = {
      setRenderTarget(target: THREE.WebGLRenderTarget) {
        targets.push(target);
      },
      render() {},
    } as unknown as THREE.WebGLRenderer;
    const source = new THREE.WebGLRenderTarget(width, height);
    composite(renderer, new THREE.PerspectiveCamera(), source);
    return { composite, targets };
  };

  it('縦横半分の大きさで先に描いてから、元の大きさで仕上げる', () => {
    const { targets } = draw(1921, 1081);
    expect(targets.map((t) => [t.width, t.height])).toEqual([[961, 541], [1921, 1081]]);
  });

  it('画面の大きさが変わると、両方の描画先の大きさを合わせ直す', () => {
    const { composite, targets } = draw(1920, 1080);
    const renderer = { setRenderTarget() {}, render() {} } as unknown as THREE.WebGLRenderer;
    composite(renderer, new THREE.PerspectiveCamera(), new THREE.WebGLRenderTarget(801, 601));
    expect(targets.map((t) => [t.width, t.height])).toEqual([[401, 301], [801, 601]]);
  });

  it('画風の切り替えの前に、両方の描画を用意する', () => {
    const { composite, targets } = draw(8, 8);
    expect(composite.passes().map((pass) => pass.target)).toEqual(targets);
  });

  it('使わない間は、両方の描画先を手放す', () => {
    const { composite, targets } = draw(8, 8);
    const freed: THREE.WebGLRenderTarget[] = [];
    for (const target of targets) target.addEventListener('dispose', () => freed.push(target));
    composite.release();
    expect(freed).toEqual(targets);
  });
});

describe('海面とみなす高さの幅', () => {
  it('波の山と谷を含み、水面より下の体を描く面より 1 cm 以上低い', () => {
    expect(WATER_BAND).toBeGreaterThan(WAVES.reduce((sum, { amplitude }) => sum + amplitude, 0));
    // 絵本の海はうねりが無いので、波の高さは crestHeight() のまま
    expect(Math.min(SEE_THROUGH_LEVEL, crestHeight()) - WATER_BAND).toBeGreaterThanOrEqual(0.01);
  });
});
