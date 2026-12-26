import * as THREE from 'three';
import { START_HOUR } from '../sim/time';
import { daylight } from '../sim/timeLight';
import { createSeaSplash } from './seaSplash';
import { SEE_THROUGH_LEVEL } from './seeThrough';
import type { StyleId } from './style';
import { causticTexture, waterPalette } from './waterAssets';

export type Lighting = ReturnType<typeof createLighting>;

export const SEA_GLOW_SPOTS = 24;

/** 値の更新と skyTex の用意は createSky がする */
export function createLighting(style: StyleId = 'pictureBook') {
  const realistic = style === 'realistic';
  const lighting = {
    sunDir: { value: new THREE.Vector3() },
    sunColor: { value: new THREE.Color() },
    ambientColor: { value: new THREE.Color() },
    skyTex: { value: null as THREE.Texture | null },
    cloudShadowMap: { value: null as THREE.Texture | null },
    cloudShadowFrame: { value: new THREE.Vector4(0, 0, 1, 0) },
    fogParams: { value: new THREE.Vector2(1 / (realistic ? 30_000 : 12_000), 0) },
    cameraCloud: { value: 0 },
    cloudFogColor: { value: new THREE.Color() },
    mist: { value: new THREE.Vector2(0, 0.01) },
    /** 雲に覆われて、太陽の円盤と照り返しが隠れる度合い */
    sunVeil: { value: 0 },
    /** 海面の波紋を作る雨の強さ */
    rainRipple: { value: 0 },
    /** xy: オーロラの方角, z: 明るさ */
    auroraShine: { value: new THREE.Vector3(0, -1, 0) },
    /** 夜光虫が光る暗さ */
    seaDarkness: { value: 0 },
    /** 海に触れた跡。xy: 原点からの相対座標, z: 半径, w: 明るさ */
    seaGlow: { value: Array.from({ length: SEA_GLOW_SPOTS }, () => new THREE.Vector4()) },
    seaGlowCount: { value: 0 },
    /** seaGlow を全部含む円。xy: 中心, z: 半径 */
    seaGlowBounds: { value: new THREE.Vector3() },
    echoWave: { value: new THREE.Vector4() },
    echoAim: { value: new THREE.Vector4() },
    waterLevel: { value: 0 },
    waterTime: { value: 0 },
    /** 水中の光を揺らすうねり 2 つの位相 */
    swellLens: { value: new THREE.Vector2() },
    waveReach: { value: SEE_THROUGH_LEVEL },
    causticMap: { value: causticTexture() },
    ...createSeaSplash(style),
    /** 水から出て濡れている体。xyz: 中心, w: 体長 */
    wetBody: { value: [new THREE.Vector4(), new THREE.Vector4()] },
    /** wetBody ごとの濡れ具合 (0〜1) */
    wetAmount: { value: new THREE.Vector2() },
    ...waterPalette(style),
  };
  applyDaylight(lighting, daylight(START_HOUR, realistic));
  return lighting;
}

const ambientShare = new THREE.Color();

export function applyDaylight(
  lighting: {
    sunDir: { value: THREE.Vector3 };
    sunColor: { value: THREE.Color };
    ambientColor: { value: THREE.Color };
    cloudFogColor: { value: THREE.Color };
  },
  light: ReturnType<typeof daylight>,
) {
  const d = light.lightDirection;
  lighting.sunDir.value.set(d.x, d.y, d.z);
  lighting.sunColor.value.setRGB(...light.lightColor);
  lighting.ambientColor.value.setRGB(...light.ambientColor);
  lighting.cloudFogColor.value
    .copy(lighting.sunColor.value)
    .multiplyScalar(0.55)
    .add(ambientShare.copy(lighting.ambientColor.value).multiplyScalar(0.9));
}

export const shader = (parameters: THREE.ShaderMaterialParameters) =>
  new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, ...parameters });

export const FULL_SCREEN_VERTEX = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = position.xy * .5 + .5;
  gl_Position = vec4(position.xy, 0., 1.);
}`;

export function fullScreenTriangle(material: THREE.ShaderMaterial) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}
