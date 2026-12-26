import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { TreeKind } from '../sim/forest';
import { hash01 } from '../sim/random';
import type { StyleId } from './style';

/** 葉の塊 1 つ。中心の高さ、横の半径、縦の半径、中心の横のずれ */
type Clump = [y: number, radius: number, tall: number, x?: number, z?: number];

const CLUMPS: Record<Exclude<TreeKind, 'conifer'>, Clump[]> = {
  broadleaf: [[0.6, 0.3, 0.3], [0.46, 0.22, 0.2, 0.2, 0.07], [0.49, 0.22, 0.2, -0.19, 0.13], [0.52, 0.21, 0.19, -0.02, -0.23], [0.8, 0.2, 0.18, 0.05, 0.04]],
  shrub: [[0.45, 0.5, 0.48], [0.34, 0.36, 0.32, 0.42, 0.1], [0.3, 0.34, 0.3, -0.34, 0.26], [0.32, 0.3, 0.28, -0.08, -0.4]],
  // 浜の松は、傾いた幹の上に平たい塊が段になる
  beach: [[0.9, 0.36, 0.11, 0.16], [0.72, 0.26, 0.09, -0.1, 0.08], [0.6, 0.2, 0.08, 0.24, -0.14]],
};

/** 針葉樹の段。下端の高さ、半径、高さ */
const TIERS: [number, number, number][] = [[0.16, 0.24, 0.3], [0.32, 0.2, 0.28], [0.48, 0.165, 0.26], [0.63, 0.125, 0.22], [0.76, 0.085, 0.24]];

/**
 * puff は (x, y, z)。z > 0 の頂点はカメラに向けて広げる円板で、(x, y) が中心からの向き、z が半径。
 * z = 0 の頂点はそのままの形で、x が縁の削れやすさ (0〜1)
 */
function painted(geometry: THREE.BufferGeometry, crown: number) {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  flat.deleteAttribute('uv');
  const count = flat.getAttribute('position').count;
  flat.setAttribute('crown', new THREE.BufferAttribute(new Float32Array(count).fill(crown), 1));
  flat.setAttribute('puff', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  return flat;
}

const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]] as const;

/** 葉の塊 1 つを、円板にする。法線は樹冠の中心から外向き */
function disc([y, radius, , x = 0, z = 0]: Clump, middle: number) {
  const out = new THREE.Vector3(x, (y - middle) * 2 + 0.12, z).normalize();
  const geometry = new THREE.BufferGeometry();
  const repeat = (values: number[]) => new THREE.Float32BufferAttribute(CORNERS.flatMap(() => values), values.length);
  geometry.setAttribute('position', repeat([x, y, z]));
  geometry.setAttribute('normal', repeat([out.x, out.y, out.z]));
  geometry.setAttribute('crown', repeat([1]));
  geometry.setAttribute('puff', new THREE.Float32BufferAttribute(CORNERS.flatMap(([u, v]) => [u, v, radius]), 3));
  return geometry;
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

function solid([y, radius, tall, x = 0, z = 0]: Clump, rough: number) {
  const geometry = painted(new THREE.IcosahedronGeometry(1, 0), 1);
  geometry.scale(radius, tall, radius).translate(x, y, z);
  ruffle(geometry, rough, new THREE.Vector3(x, y, z));
  geometry.computeVertexNormals();
  return geometry;
}

function tier([base, radius, tall]: [number, number, number], style: StyleId, sides: number) {
  const geometry = painted(new THREE.ConeGeometry(radius, tall, sides, 1, true).translate(0, base + tall / 2, 0), 1);
  // 写実と水彩は、下の縁を画素で削って枝先にする
  if (style === 'realistic' || style === 'watercolor') {
    const position = geometry.getAttribute('position');
    const puff = geometry.getAttribute('puff');
    for (let i = 0; i < position.count; i++) puff.setX(i, position.getY(i) < base + tall / 2 ? 1 : 0);
    ruffle(geometry, style === 'realistic' ? 0.16 : 0.08, new THREE.Vector3(0, base + tall * 0.4, 0));
  }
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

/** 写実の広葉樹は、大きな塊のまわりに小さな塊を散らして、樹冠の輪郭を崩す */
const SPRIGS: Clump[] = Array.from({ length: 12 }, (_, i) => {
  const around = i * 2.4;
  const high = 0.34 + (i / 12) * 0.56;
  const reach = 0.36 * Math.sin(Math.PI * (0.18 + (i / 12) * 0.72));
  return [high, 0.15 + 0.05 * hash01(i, 3), 0.15, Math.cos(around) * reach, Math.sin(around) * reach];
});

/** 高さ 1 の木。根元が原点 */
export function treeShape(style: StyleId, kind: TreeKind) {
  const parts: THREE.BufferGeometry[] = [];
  if (kind === 'conifer') {
    const tiers: [number, number, number][] =
      style === 'lowPoly' ? [[0.16, 0.28, 0.36], [0.48, 0.19, 0.32], [0.74, 0.1, 0.28]] : style === 'pictureBook' ? [[0.16, 0.25, 0.5], [0.44, 0.2, 0.56]] : TIERS;
    const sides = style === 'lowPoly' ? 5 : style === 'pictureBook' ? 14 : 8;
    parts.push(trunk(0.3, 0.028, 0), ...tiers.map((t) => tier(t, style, sides)));
  } else {
    if (kind !== 'shrub') parts.push(trunk(kind === 'beach' ? 0.86 : 0.55, kind === 'beach' ? 0.035 : 0.045, kind === 'beach' ? 0.16 : 0));
    const clumps = CLUMPS[kind];
    const middle = kind === 'broadleaf' ? 0.6 : 0.35;
    if (style === 'lowPoly') {
      parts.push(...clumps.slice(0, kind === 'beach' ? 2 : 3).map((c) => solid([c[0], c[1] * 1.15, c[2] * 1.1, c[3], c[4]], 0.12)));
    } else if (style === 'pictureBook') {
      // 絵本は、丸い飴のような 1〜2 個の玉
      const balls: Clump[] = kind === 'broadleaf' ? [[0.64, 0.37, 0.37]] : kind === 'shrub' ? [[0.42, 0.5, 0.5], [0.3, 0.34, 0.3, 0.4]] : [[0.82, 0.3, 0.3, 0.16], [0.66, 0.2, 0.2, -0.1, 0.08]];
      parts.push(...balls.map((c) => disc(c, middle)));
    } else {
      const all = style === 'watercolor' || kind !== 'broadleaf' ? clumps : [...clumps, ...SPRIGS];
      // 浜の松は平たい塊なので、横に並べる
      const spread = kind === 'beach' ? all.flatMap(([y, r, tall, x = 0, z = 0]): Clump[] => [-1, 0, 1].map((k) => [y + 0.01 * k, r * 0.62, tall, x + k * r * 0.62, z - k * r * 0.3])) : all;
      parts.push(...spread.map((c) => disc(c, middle)));
    }
  }
  return mergeGeometries(parts);
}

/**
 * 遠い木。ローポリは 4 角の底・胴・頂点だけの形を、ほかはカメラに向く板 1 枚を使い、
 * どちらも頂点シェーダーが種類ごとの太さと高さにする。立体の y は 0 (底)、0.5 (胴)、1 (頂)
 */
export function farShape(style: StyleId) {
  const geometry = new THREE.BufferGeometry();
  if (style !== 'lowPoly') {
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(CORNERS.flatMap(() => [0, 0.45, 0]), 3));
    geometry.setAttribute('puff', new THREE.Float32BufferAttribute(CORNERS.flatMap(([u, v]) => [u, v, 0.55]), 3));
    return geometry;
  }
  const sides = 4;
  const ring = (i: number, y: number): [number, number, number] => [Math.cos((i / sides) * Math.PI * 2), y, Math.sin((i / sides) * Math.PI * 2)];
  const positions: number[] = [];
  for (let i = 0; i < sides; i++) {
    positions.push(...ring(i, 0), ...ring(i, 0.5), ...ring(i + 1, 0));
    positions.push(...ring(i + 1, 0), ...ring(i, 0.5), ...ring(i + 1, 0.5));
    positions.push(...ring(i, 0.5), 0, 1, 0, ...ring(i + 1, 0.5));
  }
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('puff', new THREE.Float32BufferAttribute(new Float32Array(positions.length), 3));
  return geometry;
}

/** 高さ 1 の草の株。先のとがった葉を、輪に開く */
export function grassShape() {
  const blades = 8;
  const positions: number[] = [];
  for (let i = 0; i < blades; i++) {
    const a = (i / blades) * Math.PI * 2 + (i % 2) * 0.4;
    const [x, z] = [Math.cos(a), Math.sin(a)];
    const tall = i % 2 ? 1 : 0.72;
    positions.push(x * 0.15 - z * 0.09, -0.1, z * 0.15 + x * 0.09, x * 0.15 + z * 0.09, -0.1, z * 0.15 - x * 0.09, x * 0.6, tall, z * 0.6);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return geometry;
}
