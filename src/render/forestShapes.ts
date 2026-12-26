import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { TreeKind } from '../sim/forest';
import { hash01 } from '../sim/random';
import type { StyleId } from './style';

/** 葉の塊 1 つ。中心の高さ、横の半径、縦の半径、中心の横のずれ */
type Clump = [y: number, radius: number, tall: number, x?: number, z?: number];

const CLUMPS: Record<Exclude<TreeKind, 'conifer'>, Clump[]> = {
  broadleaf: [[0.58, 0.32, 0.32], [0.44, 0.24, 0.2, 0.22, 0.07], [0.47, 0.23, 0.2, -0.2, 0.14], [0.5, 0.22, 0.19, -0.02, -0.25], [0.8, 0.2, 0.18, 0.05, 0.04]],
  shrub: [[0.45, 0.5, 0.48], [0.34, 0.36, 0.32, 0.42, 0.1], [0.3, 0.34, 0.3, -0.34, 0.26], [0.32, 0.3, 0.28, -0.08, -0.4]],
  // 浜の松は、傾いた幹の上に平たい塊が段になる
  beach: [[0.9, 0.36, 0.11, 0.16], [0.72, 0.26, 0.09, -0.1, 0.08], [0.6, 0.2, 0.08, 0.24, -0.14]],
};

/** 針葉樹の段。下端の高さ、半径、高さ */
const TIERS: [number, number, number][] = [[0.16, 0.24, 0.3], [0.32, 0.2, 0.28], [0.48, 0.165, 0.26], [0.63, 0.125, 0.22], [0.76, 0.085, 0.24]];

function painted(geometry: THREE.BufferGeometry, crown: number) {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  flat.deleteAttribute('uv');
  flat.setAttribute('crown', new THREE.BufferAttribute(new Float32Array(flat.getAttribute('position').count).fill(crown), 1));
  return flat;
}

/** 同じ位置の頂点が同じだけ動くように、位置から決めた乱数でふくらませる */
function ruffle(geometry: THREE.BufferGeometry, amount: number, center: THREE.Vector3) {
  const position = geometry.getAttribute('position');
  const v = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i);
    const seed = Math.round(v.x * 977) ^ Math.round(v.y * 7919) ^ Math.round(v.z * 104729);
    v.sub(center).multiplyScalar(1 + (hash01(seed) - 0.5) * 2 * amount).add(center);
    position.setXYZ(i, v.x, v.y, v.z);
  }
}

/** 塊の中心から外へ向く法線。葉の塊は、面ごとの陰影より丸い陰影にする */
function roundNormals(geometry: THREE.BufferGeometry, center: THREE.Vector3) {
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const v = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i).sub(center).normalize();
    normal.setXYZ(i, v.x, v.y, v.z);
  }
}

function clump([y, radius, tall, x = 0, z = 0]: Clump, style: StyleId, detail: number, rough: number) {
  const geometry = painted(new THREE.IcosahedronGeometry(1, detail), 1);
  geometry.scale(radius, tall, radius).translate(x, y, z);
  const center = new THREE.Vector3(x, y, z);
  if (rough) ruffle(geometry, rough, center);
  if (style === 'lowPoly') geometry.computeVertexNormals();
  else roundNormals(geometry, center);
  return geometry;
}

function tier([base, radius, tall]: [number, number, number], style: StyleId, sides: number) {
  const geometry = painted(new THREE.ConeGeometry(radius, tall, sides, 1, true).translate(0, base + tall / 2, 0), 1);
  // 写実は、枝先がぎざぎざに出る
  if (style === 'realistic' || style === 'watercolor') ruffle(geometry, style === 'realistic' ? 0.22 : 0.1, new THREE.Vector3(0, base + tall * 0.4, 0));
  if (style === 'lowPoly') geometry.computeVertexNormals();
  return geometry;
}

function trunk(height: number, radius: number, lean: number) {
  // 坂で根元が浮かないように、地面の下まで伸ばす
  const geometry = painted(new THREE.CylinderGeometry(radius * 0.6, radius, height + 0.2, 5, 1, true).translate(0, height / 2 - 0.1, 0), 0);
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) position.setX(i, position.getX(i) + lean * Math.max(0, position.getY(i) / height) ** 2);
  return geometry;
}

/** 高さ 1 の木。根元が原点 */
export function treeShape(style: StyleId, kind: TreeKind) {
  const parts: THREE.BufferGeometry[] = [];
  if (kind === 'conifer') {
    const tiers = style === 'lowPoly' ? [TIERS[0]!, TIERS[2]!, TIERS[4]!] : TIERS;
    const sides = style === 'lowPoly' ? 5 : style === 'pictureBook' ? 10 : 8;
    parts.push(trunk(0.3, 0.028, 0), ...tiers.map((t, i) => tier(style === 'lowPoly' ? [t[0], t[1] * 1.15, 0.36 - i * 0.04] : t, style, sides)));
  } else {
    if (kind !== 'shrub') parts.push(trunk(kind === 'beach' ? 0.86 : 0.55, kind === 'beach' ? 0.035 : 0.045, kind === 'beach' ? 0.16 : 0));
    const clumps = CLUMPS[kind];
    if (style === 'pictureBook') {
      // 絵本は、丸い飴のような 1〜2 個の玉
      const balls: Clump[] = kind === 'broadleaf' ? [[0.62, 0.36, 0.36]] : kind === 'shrub' ? [[0.46, 0.52, 0.5], [0.3, 0.34, 0.3, 0.4]] : clumps.slice(0, 2);
      // 2 個目の小さな玉は、粗くても丸く見える
      parts.push(...balls.map((c, i) => clump(c, style, i ? 0 : 1, 0)));
    } else if (style === 'lowPoly') {
      parts.push(...clumps.slice(0, kind === 'beach' ? 2 : 3).map((c) => clump([c[0], c[1] * 1.15, c[2] * 1.1, c[3], c[4]], style, 0, 0.12)));
    } else if (style === 'watercolor') {
      parts.push(...clumps.slice(0, 1).map((c) => clump([c[0], c[1] * 1.15, c[2] * 1.1, c[3], c[4]], style, 1, 0.22)));
      parts.push(...clumps.slice(1, 3).map((c) => clump(c, style, 0, 0.18)));
    } else {
      parts.push(...clumps.map((c) => clump(c, style, 0, 0.3)));
    }
  }
  return mergeGeometries(parts);
}

/** 遠い木。4 角の底・胴・頂点だけの形を、頂点シェーダーが種類ごとの太さと高さにする。y は 0 (底)、0.5 (胴)、1 (頂) */
export function farShape() {
  const sides = 4;
  const ring = (i: number, y: number): [number, number, number] => [Math.cos((i / sides) * Math.PI * 2), y, Math.sin((i / sides) * Math.PI * 2)];
  const positions: number[] = [];
  for (let i = 0; i < sides; i++) {
    positions.push(...ring(i, 0), ...ring(i, 0.5), ...ring(i + 1, 0));
    positions.push(...ring(i + 1, 0), ...ring(i, 0.5), ...ring(i + 1, 0.5));
    positions.push(...ring(i, 0.5), 0, 1, 0, ...ring(i + 1, 0.5));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return geometry;
}

/** 高さ 1 の草の株。先のとがった葉を、輪に開く */
export function grassShape() {
  const blades = 7;
  const positions: number[] = [];
  for (let i = 0; i < blades; i++) {
    const a = (i / blades) * Math.PI * 2 + (i % 2) * 0.4;
    const [x, z] = [Math.cos(a), Math.sin(a)];
    const tall = i % 2 ? 1 : 0.72;
    positions.push(x * 0.12 - z * 0.2, -0.1, z * 0.12 + x * 0.2, x * 0.12 + z * 0.2, -0.1, z * 0.12 - x * 0.2, x * 0.7, tall, z * 0.7);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return geometry;
}
