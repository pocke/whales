import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { CLOUD_FADE, createRebuildCheck } from '../sim/cloudMaps';
import { asFloats } from '../sim/cloudBake';
import { cloudSpaceOffset } from '../sim/clouds';
import { createPuffCuller } from '../sim/puffCull';
import type { PuffInstances } from '../sim/puffInstances';
import type { World } from '../sim/world';
import { BAKE_WAIT, cloudBaker } from './cloudBaker';
import { COMMON } from './glsl';
import { shader, type Lighting } from './material';
import { noiseTexture } from './noiseTexture';
import { createRealisticClouds, type Overlay } from './realisticClouds';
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
  /** しばらく描いていなかった後に、前のフレームから持ち越す状態を捨てる */
  restart?(): void;
  /** 次の合成で画面が止まらないように、コンパイルと下準備を何フレームかに分けて済ませる */
  warmUp?(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera): Promise<void>;
  update(world: World): void;
  prepare(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera): void;
  /** 描かない間は持たなくてよいバッファを手放す */
  release?(): void;
  composite?(
    renderer: THREE.WebGLRenderer,
    camera: THREE.PerspectiveCamera,
    source: THREE.WebGLRenderTarget,
  ): THREE.Texture;
}

export function createClouds(lighting: Lighting, style: StyleId, overlay: Overlay | null = null): CloudsView {
  return style === 'realistic' ? createRealisticClouds(lighting, overlay) : createMeshClouds(lighting, style);
}

/** lumpySphere の 2 つの波を足した値の上限 */
const LUMP_PEAK = 1.5;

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
#if STYLE == 1
  // 底は平らな 1 枚の面にする
  local.y = max(local.y, aCloud.y);
#else
  local.y = max(local.y, aCloud.y + (local.y - aCloud.y) * .12);
#endif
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
#if STYLE == 1
  vec3 N = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
  if (dot(N, V) < 0.) N = -N;
#else
  vec3 shape = normalize(vCloudNormal);
  // 共有するノイズのミップは写実の雲のためのもので、こちらは一番細かい段を読む
  vec4 noise = textureLod(noiseMap, vNoise / 520., 0.);
  // 球ごとの法線より雲全体の向きを強くして、球の継ぎ目を目立たなくする
  vec3 N = normalize(mix(normalize(vNormal), shape, .76) + (noise.rgb - .5) * (STYLE == 2 ? .4 : .55));
#endif
  float l = dot(N, sunDir) * .5 + .5;
#if STYLE == 0
  // 明暗の境目を揺らして、筆で塗り分けた形にする
  l = mix(smoothstep(.40, .62, l + (noise.a - .55) * .45), l, .4);
#endif
#if STYLE == 1
  // 日の当たる面、斜めの面、陰の面の 3 色に分ける
  l = floor(clamp(l, 0., .999) * 3.) * .5;
  float g = N.y < -.6 ? 0. : 1.;
  vec3 color = vec3(.98) * (sunColor * l * .8 + ambientColor * mix(.9, 1.25, g));
#elif STYLE == 2
  // 紙の白を残した日向と、青から紫へ滲む一色の影の染み
  vec4 blot = textureLod(noiseMap, vNoise / 1300., 0.);
  float shaded = 1. - smoothstep(.36, .44, l + (blot.a - .5) * .8);
  vec3 tone = mix(vec3(.22, .36, .72), vec3(.55, .28, .62), smoothstep(.35, .65, blot.g));
  vec3 color = mix((sunColor + ambientColor) * 1.1, tone * (ambientColor * 1.2 + sunColor * .3), shaded * .9);
#else
  float g = clamp(vHeight * 1.35 + (shape.y - .2) * .2, 0., 1.);
  l *= mix(.45, 1., g);
#if STYLE == 0
  vec3 white = (ambientColor + sunColor * .95) * vec3(1.06, 1.02, .97);
  vec3 color = mix(white * vec3(.86, .76, .86), white, smoothstep(.46, .5, l));
#else
  vec3 color = vec3(.95) * (sunColor * l * .85 + ambientColor * mix(.78, 1.04, g));
#endif
#endif
  float backlight = max(dot(-V, sunDir), 0.);
#if STYLE != 1
  color += sunColor * backlight * backlight * backlight * backlight * .22;
#endif

  float alpha = smoothstep(4., 55., range) * vPresence;
#if STYLE == 2
  float facing = abs(dot(normalize(vNormal), V));
#if STYLE == 0
  float edge = smoothstep(0., .6, facing + (noise.a - .6) * .35);
#else
  float edge = smoothstep(.05, .45, facing + (noise.a - .6) * .9 + (textureLod(noiseMap, vNoise / 1100., 0.).r - .5) * .9);
#endif
  // 球のふちを一律に透かすと、雲の内側のくぼみから向こうの色が筋になって見える。透かすのは雲全体の輪郭の近くだけにする
  alpha *= max(edge, smoothstep(.1, .55, dot(shape, V)) * smoothstep(0., .35, facing));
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
  // 絵本とローポリの雲は、輪郭のはっきりした不透明な形にする
  const soft = style === 'watercolor';
  const material = shader({
    uniforms: { ...lighting, noiseMap: { value: style === 'lowPoly' ? null : noiseTexture() } },
    defines: styleDefines(style),
    vertexShader,
    fragmentShader,
    transparent: soft,
    // ふちの透けた面が深度を書くと、後ろの球が欠けて円形の段が出る
    depthWrite: !soft,
    alphaToCoverage: !soft,
  });
  // 消えかけの雲の alpha がバッファに残ると、裂け目の合成が被覆率として読む。被覆はブレンドの前の値で決まる
  if (!soft) {
    Object.assign(material, {
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.ZeroFactor,
      blendEquationAlpha: THREE.MaxEquation,
    });
  }
  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  // 球は 1 つの mesh にまとめているので、視界の外の球は three.js ではなく culler が除く
  mesh.frustumCulled = false;
  mesh.count = 0;
  const reach = 1 + LUMP_PEAK * lumpiness;
  return { mesh, cloud, height, capacity, culler: createPuffCuller(reach), puffs: null as PuffInstances | null };
}

function createMeshClouds(lighting: Lighting, style: StyleId): CloudsView {
  const flat = style === 'lowPoly';
  // ローポリは 20 面の球を大きくゆがめて、角ばった岩のような形にする
  const lumpiness = flat ? 0.3 : style === 'pictureBook' ? 0.04 : 0.17;
  const far = createLayer(lighting, style, flat ? 0 : 2, lumpiness, 4000);
  const near = createLayer(lighting, style, flat ? 0 : 6, lumpiness, 1200);
  // 透明なものは renderOrder の順に描かれるので、遠い層を先にする
  far.mesh.renderOrder = 1;
  near.mesh.renderOrder = 2;
  const object = new THREE.Group().add(far.mesh, near.mesh);

  const anchor = { x: 0, z: 0 };
  // 消えかけの雲があると毎フレーム中身が変わるので、間隔を空ける
  const outdated = createRebuildCheck(SORT_STEP, 0.1);
  let baking = false;
  let world: World;

  function fill(layer: typeof near, [matrices, clouds, heights]: Float32Array<ArrayBuffer>[]) {
    layer.puffs = { matrices: matrices!, clouds: clouds!, heights: heights! };
  }

  const frustum = new THREE.Frustum();
  const projection = new THREE.Matrix4();
  const eye = new THREE.Vector3();
  const ahead = new THREE.Vector3();
  const up = new THREE.Vector3();

  function cull(camera: THREE.PerspectiveCamera) {
    projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(object.matrixWorld);
    frustum.setFromProjectionMatrix(projection, camera.coordinateSystem, camera.reversedDepth);
    // 左右と上下の面だけを使う。手前と奥は雲の配る範囲が決めている
    const planes = frustum.planes.slice(0, 4).map((p) => ({ x: p.normal.x, y: p.normal.y, z: p.normal.z, w: p.constant }));
    eye.setFromMatrixPosition(camera.matrixWorld).sub(object.position);
    camera.getWorldDirection(ahead);
    up.setFromMatrixColumn(camera.matrixWorld, 1);
    const [e0, , , , , e5, , , e8, e9] = camera.projectionMatrix.elements;
    const lens = [e0!, e5!, e8!, e9!];
    for (const { mesh, cloud, height, culler, puffs } of [near, far]) {
      if (!puffs) continue;
      const out = { matrices: mesh.instanceMatrix.array as Float32Array<ArrayBuffer>, clouds: cloud.array as Float32Array<ArrayBuffer>, heights: height.array as Float32Array<ArrayBuffer> };
      const count = culler.cull(puffs, out, { planes, eye, ahead, up, lens });
      if (count === null) continue;
      mesh.count = count;
      // 長さ 0 の範囲は、WebGL2 では配列の終わりまでを意味する
      if (count === 0) continue;
      for (const attribute of [mesh.instanceMatrix, cloud, height]) {
        // 使っている分だけを送る
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0, count * attribute.itemSize);
        attribute.needsUpdate = true;
      }
    }
  }

  function sort(x: number, y: number, z: number) {
    if (baking || !outdated(x, z, world.clouds.revision, performance.now() / 1000)) return;
    baking = true;
    const view = { x, y, z, radius: VIEW_RADIUS, nearRadius: NEAR_RADIUS, nearCapacity: near.capacity, farCapacity: far.capacity };
    cloudBaker.bake(
      { kind: 'puffs', field: world.clouds, view },
      (maps) => {
        baking = false;
        anchor.x = x;
        anchor.z = z;
        const floats = maps.map(asFloats);
        fill(near, floats.slice(0, 3));
        fill(far, floats.slice(3));
      },
      () => (baking = false),
    );
  }

  function arrange(camera: THREE.PerspectiveCamera) {
    const offset = cloudSpaceOffset(world.origin, world.clock.weatherSeconds);
    const x = camera.position.x + offset.x;
    const y = camera.position.y;
    const z = camera.position.z + offset.z;
    sort(x, y, z);
    object.position.set(anchor.x - offset.x, 0, anchor.z - offset.z);
    object.updateMatrixWorld();
    cull(camera);
  }

  return {
    object,
    settleFrames: 1,
    async warmUp(_renderer, camera) {
      // 球の並びは Worker から届くので、届く前に裂け目を開くと雲の無い空が見える
      const deadline = performance.now() + BAKE_WAIT;
      do {
        arrange(camera);
        await new Promise(requestAnimationFrame);
      } while (baking && performance.now() < deadline);
    },
    update(state: World) {
      world = state;
    },
    prepare(_renderer, camera) {
      arrange(camera);
    },
  };
}
