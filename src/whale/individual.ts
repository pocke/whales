import { clamp, createRandom } from '../sim/math';
import type { Vec } from './shape';
import { SPECIES, type SpeciesId } from './species';

/** シードから決まる 1 頭の個体差 */
export interface Individual {
  species: SpeciesId;
  variant: string;
  /** 体長 (m) */
  length: number;
  /** 変種のメッシュに掛ける倍率 */
  scale: number;
  /** 模様のシード 0..1 */
  pattern: number;
  /** 模様や傷の濃さと量 0..1 */
  strength: number;
  /** 腹や口の周りの白さ 0..1 */
  white: number;
  /** 0 が若く、1 が老いている */
  age: number;
  /** 背びれの高さの倍率と、後ろへの傾き */
  dorsalHeight: number;
  dorsalLean: number;
  /** 頭の大きさの倍率 */
  headScale: number;
  /** 牙の長さの倍率。0 は牙なし */
  tusk: number;
}

/** マッコウの頭は、この x (体長比) より前を headScale 倍に縮める */
export const HEAD_PIVOT = 0.16;
/** 吻端は体長の半分の位置にあるので、縮めると体長がこの割合だけ短くなる */
const headShortening = (headScale: number) => (0.5 - HEAD_PIVOT) * (1 - headScale);

/** 変種のメッシュ上の点 (口、目、噴気孔など) を、個体の大きさに直す */
export function anchorOf(individual: Individual, point: Vec): Vec {
  const { length } = SPECIES[individual.species].variants.find((v) => v.id === individual.variant)!;
  const pivot = HEAD_PIVOT * length;
  let [x, y, z] = point;
  if (individual.headScale !== 1 && x > pivot) {
    const u = clamp((x - pivot) / (0.12 * length), 0, 1);
    const shrink = 1 + (individual.headScale - 1) * u * u * (3 - 2 * u);
    y *= shrink;
    z *= shrink;
    x = pivot + (x - pivot) * individual.headScale;
  }
  return [x * individual.scale, y * individual.scale, z * individual.scale];
}

export function individualOf(species: SpeciesId, seed: number): Individual {
  const next = createRandom(Math.imul(seed + 1, 2654435761) ^ (species.length * 7919 + species.charCodeAt(0)));
  const between = (low: number, high: number) => low + (high - low) * next();
  const { variants } = SPECIES[species];
  const variant = variants[Math.floor(next() * variants.length)];
  // 2 つの一様乱数の平均で、中くらいの大きさを多くする
  const size = (next() + next()) / 2;
  const [low, high] = variant.lengths;
  const length = low + (high - low) * size;
  const age = next();
  const orca = species === 'orca';
  const headScale = species === 'sperm' ? 0.86 + 0.14 * clamp((length - low) / (high - low) / 0.8, 0, 1) : 1;
  return {
    species,
    variant: variant.id,
    length,
    scale: length / (variant.length * (1 - headShortening(headScale))),
    pattern: next(),
    strength: next(),
    white: next(),
    age,
    dorsalHeight: between(0.82, 1.15) * (orca && variant.id === 'male' ? clamp(0.82 + age * 0.4, 0.82, 1) : 1),
    dorsalLean: between(-0.12, orca ? 0.3 : 0.2),
    headScale,
    tusk: species === 'narwhal' && variant.id === 'male' ? clamp(0.3 + 0.55 * age + between(-0.12, 0.15), 0.2, 1) : 0,
  };
}

/** 子クジラの age。模様のシェーダーは負の値で子と分かる */
export const CALF_AGE = -1;

/** 母親の体長に対する子の体長と、大人に対する頭の大きさ */
const CALVES: Record<SpeciesId, { size: number; head: number }> = {
  blue: { size: 0.36, head: 0.85 },
  humpback: { size: 0.38, head: 0.85 },
  sperm: { size: 0.36, head: 0.85 },
  orca: { size: 0.42, head: 1.12 },
  narwhal: { size: 0.45, head: 1.12 },
};

export function calfOf(species: SpeciesId, seed: number, motherLength: number): Individual {
  const born = individualOf(species, seed);
  // 雄の形には牙が付くので、子は雌か大人の形で作る
  const { id: variant, length: modelled } = SPECIES[species].variants.at(-1)!;
  const { size, head } = CALVES[species];
  const length = motherLength * size * (0.92 + 0.16 * born.pattern);
  return {
    ...born,
    variant,
    length,
    scale: length / (modelled * (1 - headShortening(head))),
    strength: born.strength * 0.1,
    age: CALF_AGE,
    dorsalHeight: species === 'orca' ? 0.7 : 0.85,
    headScale: head,
    tusk: 0,
  };
}
