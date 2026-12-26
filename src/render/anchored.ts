// 画面全体の加工の模様を、画面ではなく描いた物の表面に貼る。
// Bénard et al. "Dynamic Solid Textures for Real-Time Coherent Stylization" (https://artis.inrialpes.fr/Publications/2009/BBT09)
// の、距離に応じて 2 の冪の段を混ぜて画面での大きさを保つやり方
import * as THREE from 'three';
import type { Individual } from '../whale/individual';
import { shapeOf, SPECIES } from '../whale/species';
import { bodyHull, HULL_SLICES, type BodyHull } from './bodyHull';
import { orientBody } from './orientation';
import type { WhaleInstance } from './whale';

/** 原点の移動で模様が動かないように、世界の座標はこの長さで折り返す。模様の周期はこれを割り切る 2 の冪にする */
export const ANCHOR_WRAP = 32768;
/** これより奥は空とみなす。地形と海を描く 28km より先 */
const SKY = 30000;
/** 体の座標で模様を読むクジラの数。それ以外の動く物は、世界の座標で読む */
export const MAX_BODIES = 4;
/** これより透けたクジラは、後ろの景色の模様のままにする */
const SOLID = 0.5;

export const anchorShift = (origin: number) => origin % ANCHOR_WRAP;

const orientation = new THREE.Object3D();

function bodyFrame(whale: WhaleInstance) {
  const { individual } = whale;
  const species = SPECIES[individual.species];
  const { length } = species.variants.find((v) => v.id === individual.variant)!;
  orientBody(orientation, whale.yaw, whale.pitch, whale.roll);
  return {
    turn: orientation.quaternion.clone(),
    scale: individual.scale,
    swim: [
      (whale.swimStrength * species.swim.amplitude * length) / 14,
      (whale.swimPhase * species.swim.tempo) % (4 * Math.PI),
      whale.turnBend,
      length,
    ] as const,
  };
}

const UNIFORMS = /* glsl */ `
precision highp sampler3D;
uniform sampler2D depthMap;
uniform sampler3D noiseMap;
/** x, y: 射影行列の拡大率, z, w: 画面の中心のずれ */
uniform vec4 lens;
uniform vec4 depthParams;
uniform mat4 cameraMatrix;
/** 原点の移動で模様が動かないように足す、折り返した原点の位置 */
uniform vec3 originShift;
uniform int bodyCount;
/** xyz: 位置, w: 個体の倍率 */
uniform vec4 bodyPlace[${MAX_BODIES}];
/** 体の向きの逆回転 */
uniform vec4 bodyTurn[${MAX_BODIES}];
/** x: しなりの幅, y: しなりの位相, z: 旋回の曲げ, w: メッシュの体長 */
uniform vec4 bodySwim[${MAX_BODIES}];
/** x, y: 体を囲む形の前後の端, z: 中心からの届く距離 */
uniform vec4 bodyRange[${MAX_BODIES}];
uniform vec3 bodySlices[${MAX_BODIES * HULL_SLICES}];
`;

/**
 * 深度を持つ画面全体の加工のシェーダーに差し込む。
 * surfaceAt(uv, z) は、画素に描いた物の表面に付いた座標を返す。陸と海は世界の座標、空は向き、クジラは体の座標
 */
export const ANCHORED = /* glsl */ `
${UNIFORMS}
float viewZ(vec2 uv) {
  float d = textureLod(depthMap, uv, 0.).r;
#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
  return exp2(d * depthParams.z) - 1.;
#else
  return depthParams.y / (d + depthParams.x);
#endif
}

vec3 turnBy(vec4 r, vec3 v) { return v + 2. * cross(r.xyz, cross(r.xyz, v) + r.w * v); }

struct Surface {
  vec3 p;
  /** p に足すと、原点の移動で変わらない座標になる */
  vec3 shift;
  vec3 dx, dy;
  vec3 normal;
  /** カメラからの距離。模様の段を選ぶ。奥行きと違い、カメラを回しても変わらない */
  float dist;
  /** カメラからの向きと、その画面上の変化 */
  vec3 toward, turnX, turnY;
  /** 浅い角度で見ている度合い (0〜1)。体と空は 0 */
  float distant;
};

Surface surfaceAt(vec2 uv, float z) {
  vec3 ray = mat3(cameraMatrix) * vec3((uv * 2. - 1. + lens.zw) / lens.xy, -1.);
  bool sky = z > ${SKY}.;
  vec3 rel = sky ? normalize(ray) * 4096. : ray * z;
  Surface s;
  s.dx = dFdx(rel);
  s.dy = dFdy(rel);
  s.dist = length(rel);
  vec3 across = cross(s.dx, s.dy);
  s.normal = sky ? rel / 4096. : across * inversesqrt(max(dot(across, across), 1e-30));
  s.toward = rel / max(s.dist, 1e-6);
  s.turnX = dFdx(s.toward);
  s.turnY = dFdy(s.toward);
  s.distant = sky ? 0. : 1. - smoothstep(.08, .3, abs(dot(s.normal, s.toward)));
  s.p = sky ? rel : cameraMatrix[3].xyz + rel;
  s.shift = sky ? vec3(0.) : originShift;
  if (sky) return s;
  for (int i = 0; i < bodyCount; i++) {
    vec3 d = s.p - bodyPlace[i].xyz;
    if (dot(d, d) > bodyRange[i].z * bodyRange[i].z) continue;
    vec3 q = turnBy(bodyTurn[i], d) / bodyPlace[i].w;
    vec4 swim = bodySwim[i];
    float u = q.x / swim.w;
    float k = clamp((.21 - u) / .71, 0., 1.);
    q.y -= swim.x * k * k * sin(swim.y + u * 3.9);
    q.z -= swim.z * u * u * swim.w * .28;
    float along = (q.x - bodyRange[i].x) / (bodyRange[i].y - bodyRange[i].x) * ${HULL_SLICES}.;
    if (along < 0. || along >= ${HULL_SLICES}.) continue;
    vec3 slice = bodySlices[i * ${HULL_SLICES} + int(along)];
    if (q.y < slice.x || q.y > slice.y || abs(q.z) > slice.z) continue;
    s.p = q * bodyPlace[i].w;
    s.shift = vec3(0.);
    s.dx = turnBy(bodyTurn[i], s.dx);
    s.dy = turnBy(bodyTurn[i], s.dy);
    s.normal = turnBy(bodyTurn[i], s.normal);
    s.distant = 0.;
    break;
  }
  return s;
}

/** 距離 1 あたりの、画面の高さに対する割合 fraction の長さ */
float screenSpan(float fraction) { return fraction * 2. / lens.y; }

/**
 * 表面に貼り付いた 3D ノイズ。周期は距離の k 倍に近い 2 の冪を混ぜる
 */
vec4 anchoredNoise(Surface s, float k) {
  float level = log2(max(s.dist, 8.) * k);
  float size = exp2(floor(level));
  // ミップ 0 で読むと、海面を浅く見る所や輪郭で折り返しが出て、泳ぐ間ちらつく
  vec4 fine = textureGrad(noiseMap, (mod(s.shift, size) + s.p) / size, s.dx / size, s.dy / size);
  float wide = size * 2.;
  vec4 coarse = textureGrad(noiseMap, (mod(s.shift, wide) + s.p) / wide, s.dx / wide, s.dy / wide);
  return mix(fine, coarse, fract(level));
}

/** 2 段の周期を、面の向きに近い 3 方向の平面から投影して足し込む */
void project(sampler2D map, vec3 p, vec3 shift, vec3 px, vec3 py, vec3 normal, float level, float share, inout vec4 sum, inout float total) {
  // 2 段を混ぜるのは段の中ほどだけにして、ほとんどの画素は 1 段で済ませる
  float low = floor(level), upper = smoothstep(.3, .7, level - low);
  vec3 facing = normal * normal;
  facing *= facing;
  facing *= facing;
  facing = max(facing / max(dot(facing, vec3(1.)), 1e-12) - .08, 0.);
  for (int octave = 0; octave < 2; octave++) {
    float weight = share * (octave == 0 ? 1. - upper : upper);
    if (weight <= 0.) continue;
    float size = exp2(low + float(octave));
    vec3 at = (mod(shift, size) + p) / size, gx = px / size, gy = py / size;
    // 段と投影する向きごとにずらして、同じ模様が重ならないようにする
    vec2 offset = fract((low + float(octave)) * vec2(.37, .61));
    if (facing.x > 0.) {
      float w = weight * facing.x;
      sum += w * (textureGrad(map, at.zy + offset, gx.zy, gy.zy) - .5);
      total += w * w;
    }
    if (facing.y > 0.) {
      float w = weight * facing.y;
      sum += w * (textureGrad(map, at.xz + offset + .31, gx.xz, gy.xz) - .5);
      total += w * w;
    }
    if (facing.z > 0.) {
      float w = weight * facing.z;
      sum += w * (textureGrad(map, at.xy + offset + .73, gx.xy, gy.xy) - .5);
      total += w * w;
    }
  }
}

/**
 * 表面に貼り付いた 2D の模様。画面の高さに対する割合 fraction を 1 周期にする。
 * 値が 0.5 を中心に散る模様では、重ねてもコントラストが落ちないように混ぜる
 */
vec4 anchoredTexture(sampler2D map, Surface s, float fraction) {
  vec4 sum = vec4(0.);
  float total = 0.;
  // 遠くの海面や地面は浅い角度で見るので、表面に貼ると模様が横に伸びた筋になる。
  // 泳いでもほとんど視差が無い距離なので、空と同じく向きで読む
  float far = s.distant * smoothstep(60., 250., s.dist);
  if (far < 1.) project(map, s.p, s.shift, s.dx, s.dy, s.normal, min(log2(max(s.dist, 2.) * screenSpan(fraction)), 14.), 1. - far, sum, total);
  if (far > 0.) project(map, s.toward * 4096., vec3(0.), s.turnX * 4096., s.turnY * 4096., s.toward, log2(4096. * screenSpan(fraction)), far, sum, total);
  return .5 + sum * inversesqrt(max(total, 1e-12));
}
`;

const hulls = new WeakMap<object, BodyHull[]>();

function hullOf(whale: WhaleInstance, swell: boolean) {
  const open = whale.individual.species === 'blue' && (whale.extra?.[0] ?? 0) > 0;
  let cached = hulls.get(whale.individual);
  if (!cached) hulls.set(whale.individual, (cached = []));
  return (cached[Number(swell) + Number(open) * 2] ??= bodyHull(whale.individual, swell, open));
}

/** 画面に入るかを調べる球の半径 (m)。体を囲む形は作るのに数 ms かかるので使わない。牙は体長ほど前に伸びる */
export const cullRadius = ({ species, variant, length }: Individual) => length * (shapeOf(species, variant).tusk ? 1.3 : 0.85);

/** しなりと旋回の曲げを含めて、体が基準点から届く距離 (m) */
function reachOf(whale: WhaleInstance, hull: BodyHull) {
  const { scale, swim } = bodyFrame(whale);
  const [amplitude, , turnBend, length] = swim;
  return (hull.radius + Math.abs(amplitude) + Math.abs(turnBend) * length * 0.28) * scale;
}

/** ANCHORED を差し込んだシェーダーの uniform と、その更新。画風ごとに 1 組持つ。swell は絵本の頭を大きくした形 */
export function createAnchor(swell = false) {
  const vectors = (count: number) => ({ value: Array.from({ length: count }, () => new THREE.Vector4()) });
  const uniforms = {
    depthMap: { value: null as THREE.Texture | null },
    lens: { value: new THREE.Vector4(1, 1, 0, 0) },
    depthParams: { value: new THREE.Vector4() },
    cameraMatrix: { value: new THREE.Matrix4() },
    originShift: { value: new THREE.Vector3() },
    bodyCount: { value: 0 },
    bodyPlace: vectors(MAX_BODIES),
    bodyTurn: vectors(MAX_BODIES),
    bodySwim: vectors(MAX_BODIES),
    bodyRange: vectors(MAX_BODIES),
    bodySlices: { value: Array.from({ length: MAX_BODIES * HULL_SLICES }, () => new THREE.Vector3()) },
  };
  const chosen: WhaleInstance[] = [];
  let previous = new Set<WhaleInstance>();
  const frustum = new THREE.Frustum();
  const projection = new THREE.Matrix4();
  const sphere = new THREE.Sphere();
  const size = new Map<WhaleInstance, number>();
  let followed: { list: readonly WhaleInstance[]; own: WhaleInstance } | null = null;

  const chooseBodies = (list: readonly WhaleInstance[], own: WhaleInstance, camera: THREE.PerspectiveCamera) => {
    const viewpoint = camera.position;
    projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projection);
    size.clear();
    chosen.length = 0;
    for (const whale of list) {
      if (whale.opacity < SOLID) continue;
      const { x, y, z } = whale.position;
      const distance = Math.hypot(x - viewpoint.x, y - viewpoint.y, z - viewpoint.z);
      sphere.center.set(x, y, z);
      sphere.radius = cullRadius(whale.individual);
      if (!frustum.intersectsSphere(sphere)) continue;
      // 大きさが拮抗する 2 頭がコマごとに入れ替わると模様が飛ぶので、選んでいた方を優先する
      const held = previous.has(whale) ? 1.2 : 1;
      size.set(whale, whale === own ? Infinity : (held * whale.individual.length) / Math.max(distance, 1));
      chosen.push(whale);
    }
    chosen.sort((a, b) => size.get(b)! - size.get(a)!);
    uniforms.bodyCount.value = Math.min(chosen.length, MAX_BODIES);
    previous = new Set(chosen.slice(0, MAX_BODIES));
    for (let i = 0; i < uniforms.bodyCount.value; i++) {
      const whale = chosen[i]!;
      const { position } = whale;
      const { turn, scale, swim } = bodyFrame(whale);
      const hull = hullOf(whale, swell);
      turn.invert();
      uniforms.bodyPlace.value[i]!.set(position.x, position.y, position.z, scale);
      uniforms.bodyTurn.value[i]!.set(turn.x, turn.y, turn.z, turn.w);
      uniforms.bodySwim.value[i]!.set(...swim);
      uniforms.bodyRange.value[i]!.set(hull.xMin, hull.xMax, reachOf(whale, hull), 0);
      hull.slices.forEach((slice, k) => uniforms.bodySlices.value[i * HULL_SLICES + k]!.set(...slice));
    }
  };

  return {
    uniforms,
    /** 毎フレームの世界の状態。list は描くクジラ、own はプレイヤー */
    follow({ x, z }: { x: number; z: number }, list: readonly WhaleInstance[], own: WhaleInstance) {
      uniforms.originShift.value.set(anchorShift(x), 0, anchorShift(z));
      followed = { list, own };
    },
    setView(camera: THREE.PerspectiveCamera, source: THREE.WebGLRenderTarget) {
      const p = camera.projectionMatrix.elements;
      uniforms.depthMap.value = source.depthTexture;
      uniforms.lens.value.set(p[0]!, p[5]!, p[8]!, p[9]!);
      uniforms.depthParams.value.set(p[10]!, p[14]!, Math.log2(camera.far + 1), 0);
      uniforms.cameraMatrix.value.copy(camera.matrixWorld);
      if (followed) chooseBodies(followed.list, followed.own, camera);
    },
  };
}

export type Anchor = ReturnType<typeof createAnchor>;
