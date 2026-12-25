import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { CLOUD_FADE, createRebuildCheck } from '../sim/cloudMaps';
import { cloudsNear, cloudSpaceOffset, placedPuff, PUFF_SQUASH, puffScale, type CloudField } from '../sim/clouds';
import type { World } from '../sim/world';
import { COMMON } from './glsl';
import { shader, type Lighting } from './material';
import { noiseTexture } from './noiseTexture';
import { createRealisticClouds } from './realisticClouds';
import { styleDefines, type StyleId } from './style';

const VIEW_RADIUS = 12_500;
/** この距離より近い球は細かいメッシュで描く */
const NEAR_RADIUS = 3000;
/** この距離ぶん動いたら並べ直す */
const SORT_STEP = 40;

export interface CloudsView {
  object: THREE.Object3D;
  /** 静止画でも、画がまとまるまでに描く回数 */
  settleFrames: number;
  update(world: World): void;
  prepare(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera): void;
  composite?(
    renderer: THREE.WebGLRenderer,
    camera: THREE.PerspectiveCamera,
    source: THREE.WebGLRenderTarget,
  ): THREE.Texture;
}

export function createClouds(lighting: Lighting, style: StyleId): CloudsView {
  return style === 'realistic' ? createRealisticClouds(lighting) : createMeshClouds(lighting, style);
}

/** 球をでこぼこにする。形は起動時に決め、頂点シェーダーではノイズを計算しない */
function lumpySphere(detail: number, lumpiness: number) {
  const sphere = new THREE.IcosahedronGeometry(1, detail);
  // 法線と uv を残すと、面の境目の頂点が共有されない
  sphere.deleteAttribute('normal');
  sphere.deleteAttribute('uv');
  const geometry = mergeVertices(sphere);
  const position = geometry.getAttribute('position') as THREE.BufferAttribute;
  const p = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i);
    const bulge =
      Math.sin(p.x * 3.1 + p.y * 1.7 + 0.4) * Math.sin(p.y * 2.9 - p.z * 2.2) * Math.sin(p.z * 3.3 + p.x * 1.3 + 1.1) +
      0.5 * Math.sin(p.x * 6.3 - p.z * 4.1) * Math.sin(p.y * 5.7 + p.x * 2.3 + 2);
    p.multiplyScalar(1 + lumpiness * bulge);
    position.setXYZ(i, p.x, p.y, p.z);
  }
  geometry.computeVertexNormals();
  return geometry;
}

const vertexShader = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
/** xz: 雲の中心 (モデル座標), y: 底の高度, w: 雲の水平の半径 */
in vec4 aCloud;
/** 雲の高さ */
in float aHeight;
out vec3 vWorld, vNormal, vCloudNormal, vNoise;
out float vHeight, vPresence;
void main() {
  mat3 m = mat3(instanceMatrix);
  vec3 squared = vec3(dot(m[0], m[0]), dot(m[1], m[1]), dot(m[2], m[2]));
  vec3 center = instanceMatrix[3].xyz;
  vec3 shape = m * position;
  float away = distance((modelMatrix * vec4(center, 1.)).xz, cameraPosition.xz);
#if STYLE == 1
  shape *= 1. - smoothstep(${CLOUD_FADE.start}., ${CLOUD_FADE.end}., away);
#endif
  vec3 local = center + shape;
  local.y = max(local.y, aCloud.y + (local.y - aCloud.y) * .12);
  vNormal = m * (normal / squared);
  vCloudNormal = (local - vec3(aCloud.x, aCloud.y + aHeight * .3, aCloud.z)) / vec3(aCloud.w, aHeight * .55, aCloud.w);
  vHeight = (local.y - aCloud.y) / aHeight;
  vPresence = 1. - smoothstep(${CLOUD_FADE.start}., ${CLOUD_FADE.end}., away);
  vNoise = local - vec3(aCloud.x, 0., aCloud.z);
  vec4 world = modelMatrix * vec4(local, 1.);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
  #include <logdepthbuf_vertex>
}`;

const fragmentShader = /* glsl */ `
#include <logdepthbuf_pars_fragment>
${COMMON}
precision highp sampler3D;
uniform sampler3D noiseMap;
in vec3 vWorld, vNormal, vCloudNormal, vNoise;
in float vHeight, vPresence;
out vec4 outColor;
void main() {
  #include <logdepthbuf_fragment>
  vec3 toEye = cameraPosition - vWorld;
  float range = length(toEye);
  vec3 V = toEye / range;
  vec3 shape = normalize(vCloudNormal);
#if STYLE == 1
  vec3 face = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
  if (dot(face, V) < 0.) face = -face;
  vec3 N = normalize(mix(face, shape, .3));
#else
  vec4 noise = texture(noiseMap, vNoise / 520.);
  // 球ごとの法線より雲全体の向きを強くして、球の継ぎ目を目立たなくする
  vec3 N = normalize(mix(normalize(vNormal), shape, .62) + (noise.rgb - .5) * (STYLE == 2 ? .5 : .8));
#endif
  float l = dot(N, sunDir) * .5 + .5;
#if STYLE == 0
  l = mix(smoothstep(.40, .62, l), l, .45);
#elif STYLE == 2
  l = smoothstep(.15, .85, l + (noise.a - .5) * .35);
#endif
  float g = clamp(vHeight * 1.35 + (shape.y - .2) * .2, 0., 1.);
  l *= mix(.45, 1., g);
  vec3 color = vec3(.95) * (sunColor * l * .85 + ambientColor * mix(.78, 1.04, g));
#if STYLE == 2
  // 日陰に絵の具の色むらを足す
  color = mix(color, color * vec3(.9, .93, 1.06), smoothstep(.45, .7, noise.g) * (1. - l));
#endif
  float backlight = max(dot(-V, sunDir), 0.);
  color += sunColor * backlight * backlight * backlight * backlight * .22;

  float alpha = smoothstep(4., 55., range) * vPresence;
#if STYLE == 0
  float facing = abs(dot(normalize(vNormal), V));
  alpha *= smoothstep(0., .6, facing + (noise.a - .6) * .35);
#elif STYLE == 2
  float facing = abs(dot(normalize(vNormal), V));
  alpha *= smoothstep(0., .85, facing + (noise.a - .6) * 1.1);
#endif
  if (alpha < .02) discard;
  outColor = vec4(applyFog(color, vWorld), alpha);
}`;

function createLayer(lighting: Lighting, style: StyleId, detail: number, lumpiness: number, capacity: number) {
  const geometry = lumpySphere(detail, lumpiness);
  const cloud = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
  const height = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1);
  geometry.setAttribute('aCloud', cloud);
  geometry.setAttribute('aHeight', height);
  const soft = style !== 'lowPoly';
  const material = shader({
    uniforms: { ...lighting, noiseMap: { value: soft ? noiseTexture() : null } },
    defines: styleDefines(style),
    vertexShader,
    fragmentShader,
    transparent: soft,
    // ふちの透けた面が深度を書くと、後ろの球が欠けて円形の段が出る
    depthWrite: !soft,
    alphaToCoverage: !soft,
  });
  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.frustumCulled = false;
  mesh.count = 0;
  return { mesh, cloud, height, capacity };
}

interface PlacedPuff {
  x: number;
  y: number;
  z: number;
  radius: number;
  yaw: number;
  cloudX: number;
  cloudZ: number;
  base: number;
  cloudRadius: number;
  height: number;
  distance: number;
}

function puffsAround(field: CloudField, x: number, y: number, z: number): PlacedPuff[] {
  const puffs: PlacedPuff[] = [];
  for (const { cloud, strength } of cloudsNear(field, x, z, VIEW_RADIUS)) {
    const top = Math.max(...cloud.puffs.map((p) => p.y + p.radius * PUFF_SQUASH));
    for (const puff of cloud.puffs) {
      const placed = placedPuff(cloud, puff, strength);
      puffs.push({
        ...placed,
        cloudX: cloud.x,
        cloudZ: cloud.z,
        base: cloud.base,
        cloudRadius: cloud.radius * puffScale(strength),
        height: Math.max(1, (top - cloud.base) * puffScale(strength)),
        distance: Math.hypot(placed.x - x, placed.y - y, placed.z - z),
      });
    }
  }
  return puffs.sort((a, b) => b.distance - a.distance);
}

function createMeshClouds(lighting: Lighting, style: StyleId): CloudsView {
  const flat = style === 'lowPoly';
  const lumpiness = flat ? 0.08 : 0.17;
  const far = createLayer(lighting, style, flat ? 1 : 2, lumpiness, 4000);
  const near = createLayer(lighting, style, flat ? 1 : 6, lumpiness, 1200);
  // 透明なものは renderOrder の順に描かれるので、遠い層を先にする
  far.mesh.renderOrder = 1;
  near.mesh.renderOrder = 2;
  const object = new THREE.Group().add(far.mesh, near.mesh);

  const matrix = new THREE.Matrix4();
  const rotation = new THREE.Quaternion();
  const position = new THREE.Vector3();
  const size = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const anchor = { x: 0, z: 0 };
  // 消えかけの雲があると毎フレーム中身が変わるので、間隔を空ける
  const outdated = createRebuildCheck(SORT_STEP, 0.1);
  let world: World;

  function fill(layer: typeof near, puffs: PlacedPuff[]) {
    // あふれるときは奥の球から捨てる
    const shown = puffs.slice(Math.max(0, puffs.length - layer.capacity));
    shown.forEach((puff, i) => {
      rotation.setFromAxisAngle(up, puff.yaw);
      position.set(puff.x - anchor.x, puff.y, puff.z - anchor.z);
      size.set(puff.radius, puff.radius * PUFF_SQUASH, puff.radius);
      layer.mesh.setMatrixAt(i, matrix.compose(position, rotation, size));
      layer.cloud.setXYZW(i, puff.cloudX - anchor.x, puff.base, puff.cloudZ - anchor.z, puff.cloudRadius);
      layer.height.setX(i, puff.height);
    });
    layer.mesh.count = shown.length;
    // 使っている分だけを送る
    for (const attribute of [layer.mesh.instanceMatrix, layer.cloud, layer.height]) {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, shown.length * attribute.itemSize);
    }
    layer.mesh.instanceMatrix.needsUpdate = true;
    layer.cloud.needsUpdate = true;
    layer.height.needsUpdate = true;
  }

  return {
    object,
    settleFrames: 1,
    update(state: World) {
      world = state;
    },
    prepare(_renderer, camera) {
      const offset = cloudSpaceOffset(world.origin, world.clock.weatherSeconds);
      const x = camera.position.x + offset.x;
      const y = camera.position.y;
      const z = camera.position.z + offset.z;
      if (outdated(x, z, world.clouds.revision, performance.now() / 1000)) {
        anchor.x = x;
        anchor.z = z;
        const puffs = puffsAround(world.clouds, x, y, z);
        fill(far, puffs.filter((p) => p.distance >= NEAR_RADIUS));
        fill(near, puffs.filter((p) => p.distance < NEAR_RADIUS));
      }
      object.position.set(anchor.x - offset.x, 0, anchor.z - offset.z);
      object.updateMatrixWorld();
    },
  };
}
