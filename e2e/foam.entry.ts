import * as THREE from 'three';
import { createLighting } from '../src/render/material';
import { createSplash } from '../src/render/splash';
import { STYLES } from '../src/render/style';
import { createWaterFx } from '../src/sim/waterFx';

const SIZE = 256;
const renderer = new THREE.WebGLRenderer({ preserveDrawingBuffer: true });
renderer.setSize(SIZE, SIZE);

/** 水面の泡だけが目立つ、着水から 1.5 秒後のしぶきを、高さ eye のカメラから描く */
function draw(style: (typeof STYLES)[number], eye: number, waterLevel: number) {
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 500);
  // 水面の近くから水平に見ると泡が細い線になるので、近くから視野を狭めて見下ろす
  const distance = Math.abs(eye) < 1 ? 12 : 30;
  camera.position.set(0, eye, -distance);
  camera.lookAt(0, 0, 0);
  const lighting = createLighting(style);
  lighting.waterLevel.value = waterLevel;
  const fx = createWaterFx();
  Object.assign(fx.splashes[0], { kind: 'enter', x: 0, y: 0, z: 0, yaw: 0, size: 14, strength: 1, start: 0, seed: 1 });
  fx.time = 1.5;
  const splash = createSplash(lighting, style, fx);
  splash.draw({ x: 0, z: 0 }, 0);
  renderer.render(new THREE.Scene().add(splash.object), camera);
  const pixels = new Uint8Array(SIZE * SIZE * 4);
  const gl = renderer.getContext();
  gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  return pixels;
}

/** 明るさが目に見えて違う画素の数 */
const differing = (a: Uint8Array, b: Uint8Array) => a.filter((value, i) => i % 4 === 0 && Math.abs(value - b[i]) > 16).length;

// 高さ 4m は画面の上の位置を測るため、±0.4m は実際に水面を越えるときの高さ
const results = STYLES.filter((style) => style !== 'realistic').flatMap((style) =>
  [4, 0.4, -0.4].map((eye) => {
    const above = draw(style, eye, eye - 0.01);
    const empty = new Uint8Array(above.length);
    return { style, eye, painted: differing(above, empty), moved: differing(above, draw(style, eye, eye + 0.01)) };
  }),
);
document.body.dataset.foam = JSON.stringify(results);
