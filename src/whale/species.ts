import { normalize, shapeField, sideAt, xOf, type Shape, type Vec } from './shape';
import { BLUE_FEATURES, blueShape } from './shapes/blue';
import type { Features } from './shapes/features';
import { HUMPBACK_FEATURES, humpbackShape } from './shapes/humpback';
import { NARWHAL_FEATURES, narwhalShape } from './shapes/narwhal';
import { ORCA_FEATURES, orcaShape } from './shapes/orca';
import { SPERM_FEATURES, spermShape } from './shapes/sperm';

export const SPECIES_IDS = ['blue', 'humpback', 'sperm', 'orca', 'narwhal'] as const;
export type SpeciesId = (typeof SPECIES_IDS)[number];
export const DEFAULT_SPECIES: SpeciesId = 'humpback';

export const isSpeciesId = (value: unknown): value is SpeciesId => SPECIES_IDS.includes(value as SpeciesId);

export interface Variant {
  id: string;
  /** メッシュを作る体長 (m) */
  length: number;
  /** 個体の体長の範囲 (m) */
  lengths: [number, number];
  /** 口角、目、噴気孔。位置は Species と同じ座標系で、この変種のメッシュ上の点 */
  mouth: Vec;
  eye: Vec;
  blowhole: { position: Vec; direction: Vec };
}

/** 位置は体の中心を原点とするメートル。x が前、y が上、z が右 */
export interface Species {
  id: SpeciesId;
  /** 既定の変種の体長 (m) */
  length: number;
  /** 胴の最も太いところの半径 (m)。衝突を避ける距離とカメラ距離に使う */
  girth: number;
  /** 泳ぎのしなり。amplitude は体長あたりの振れ幅の倍率、tempo は周期の速さの倍率 */
  swim: { amplitude: number; tempo: number };
  features: Features;
  variants: Variant[];
}

const SHAPES: Record<SpeciesId, Record<string, () => Shape>> = {
  blue: { adult: blueShape },
  humpback: { adult: humpbackShape },
  sperm: { adult: spermShape },
  orca: { male: () => orcaShape('male'), female: () => orcaShape('female') },
  narwhal: { male: () => narwhalShape('male'), female: () => narwhalShape('female') },
};

export function shapeOf(species: SpeciesId, variant: string): Shape {
  const shape = SHAPES[species][variant];
  if (!shape) throw new Error(`unknown variant: ${species} ${variant}`);
  return shape();
}

/** こぶを含めた体の上面を、外から下ろした二分探索で求める */
function topOf(shape: Shape, x: number, z: number): Vec {
  const { sdf, max } = shapeField(shape, 0);
  let low = 0;
  let high = max[1] + 1;
  for (let i = 0; i < 40; i++) {
    const middle = (low + high) / 2;
    if (sdf(x, middle, z) < 0) low = middle;
    else high = middle;
  }
  return [x, low, z];
}

function variantOf(id: SpeciesId, variant: string, features: Features, lengths: [number, number]): Variant {
  const shape = shapeOf(id, variant);
  const L = shape.length;
  const [eyeS, eyeY] = features.eye;
  const [mouthS, mouthY] = features.mouth[0];
  const { s, z, direction } = features.blowhole;
  return {
    id: variant,
    length: L,
    lengths,
    mouth: [xOf(shape, mouthS), mouthY * L, 0],
    eye: [xOf(shape, eyeS), eyeY * L, sideAt(shape, eyeS, eyeY)],
    blowhole: { position: topOf(shape, xOf(shape, s), z * L), direction: normalize(direction) },
  };
}

function define(
  id: SpeciesId,
  features: Features,
  swim: Species['swim'],
  lengths: Record<string, [number, number]>,
): Species {
  const variants = Object.entries(lengths).map(([variant, range]) => variantOf(id, variant, features, range));
  const shape = shapeOf(id, variants[0].id);
  const L = shape.length;
  const girth = Math.max(...shape.body.map(([, top, bottom, side]) => Math.max((top - bottom) / 2, side))) * L;
  return { id, length: L, girth, swim, features, variants };
}

export const SPECIES: Record<SpeciesId, Species> = {
  blue: define('blue', BLUE_FEATURES, { amplitude: 0.8, tempo: 0.75 }, { adult: [23, 27] }),
  humpback: define('humpback', HUMPBACK_FEATURES, { amplitude: 1, tempo: 1 }, { adult: [12, 15.5] }),
  sperm: define('sperm', SPERM_FEATURES, { amplitude: 0.85, tempo: 0.85 }, { adult: [11, 18] }),
  orca: define('orca', ORCA_FEATURES, { amplitude: 1.1, tempo: 1.45 }, { male: [7, 9], female: [5.5, 7.5] }),
  narwhal: define('narwhal', NARWHAL_FEATURES, { amplitude: 1.15, tempo: 1.8 }, { male: [4, 4.7], female: [3.6, 4.2] }),
};
