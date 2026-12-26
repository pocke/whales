import * as THREE from 'three';
import { createLighting, fullScreenTriangle } from '../src/render/material';
import { createRiftPortal, type RiftSide } from '../src/render/rift';
import { createSky } from '../src/render/sky';

const WIDTH = 320;
const HEIGHT = 180;
const renderer = new THREE.WebGLRenderer({ logarithmicDepthBuffer: true });
renderer.setSize(WIDTH, HEIGHT);
const target = new THREE.WebGLRenderTarget(WIDTH, HEIGHT, { samples: 4, depthTexture: new THREE.DepthTexture(WIDTH, HEIGHT, THREE.FloatType) });
const camera = new THREE.PerspectiveCamera(50, WIDTH / HEIGHT, 2, 40000);
camera.updateMatrixWorld();

const side = (object: THREE.Object3D): RiftSide => ({ scene: new THREE.Scene().add(object), clipped: new THREE.Group() });
const lighting = createLighting('lowPoly');
const sky = side(createSky(lighting, 'lowPoly').object);
// 深度の中ほどに描くので、窓の深度が奥からわずかにずれても塗れる。窓の形の基準にする
const reference = side(
  fullScreenTriangle(new THREE.ShaderMaterial({ vertexShader: 'void main() { gl_Position = vec4(position.xy, 0., 1.); }' })),
);
const current = side(new THREE.Group());
const portal = createRiftPortal(false);
portal.shape(1);

/** 裂け目の窓の中だけに next を描いて、塗れた画素を返す */
function draw(next: RiftSide) {
  renderer.setRenderTarget(target);
  renderer.setClearColor(0, 0);
  renderer.clear();
  portal.pass(current, next).drawNext(renderer, camera, target);
  const pixels = new Uint8Array(WIDTH * HEIGHT * 4);
  renderer.readRenderTargetPixels(target, 0, 0, WIDTH, HEIGHT, pixels);
  return Array.from({ length: WIDTH * HEIGHT }, (_, i) => pixels[i * 4 + 3]! === 255);
}

const results = [0, 0.3, 0.7, -0.5].flatMap((yaw) =>
  [31, 57.3, 143.7].map((distance) => {
    // カメラの正面に、面の向きを振って置く
    const pose = { x: 0, y: 0, z: -distance, yaw: -Math.PI / 2 + yaw, halfWidth: distance * 0.6, halfHeight: distance * 0.35, whaleY: 0, length: 14 };
    portal.place(pose, { x: 0, z: 0 }, 1, 0, camera, { x: 0, y: 0, halfWidth: 0.1, halfHeight: 0.1 });
    const opened = draw(reference);
    const painted = draw(sky);
    return { yaw, distance, opened: opened.filter(Boolean).length, missed: opened.filter((inside, i) => inside && !painted[i]).length };
  }),
);
document.body.dataset.painted = JSON.stringify(results);
