import type { WhaleMeshData } from './buildMesh';
import { bladeFrame, bodyTable, sectionAt, sectionPoint, sideAt, xOf, type Blade, type Shape, type Vec } from './shape';
import { shapeOf, SPECIES, type SpeciesId } from './species';
import { tuskAxis } from './tusk';

/** 面の塗り分け。色は画風の側が種ごとのパレットから選ぶ */
export const PAINT = { back: 0, belly: 1, mid: 2, scar: 3, eye: 4 } as const;

interface Design {
  /** 胴の輪を置く位置 (吻端が 0) */
  stations: number[];
  /** 輪の頂点の、真上からの角度。間の 4 つの帯を上から 0..3 と数え、色の境目をここに合わせる */
  angles: [number, number, number];
  /** 胴の面の色。s は面の前後の位置、band は上からの帯 */
  body(s: number, band: number, index: number, half: number): number;
  /** ひれの面の色。under は下の面 */
  fin?(kind: Blade['kind'], under: boolean, n: number): number;
  /** ひれの輪を置く、翼幅方向の位置 */
  spans?: Partial<Record<Blade['kind'], number[]>>;
}

const { back, belly, mid, scar, eye } = PAINT;

/** 面の番号から決まる、ばらけた 0..1 の値 */
const scatter = (index: number) => ((index * 2654435761) >>> 8) / 2 ** 24;

const DESIGNS: Record<SpeciesId, Design> = {
  blue: {
    stations: [0.006, 0.05, 0.13, 0.23, 0.35, 0.5, 0.65, 0.78, 0.88, 0.955],
    angles: [0.8, 1.55, 2.3],
    body: (s, band, index) => {
      if (band === 3) return s < 0.55 ? (index % 2 ? belly : mid) : mid;
      return scatter(index) > 0.72 ? mid : back;
    },
    fin: (_, under) => (under ? belly : back),
  },
  humpback: {
    stations: [0.008, 0.05, 0.13, 0.23, 0.34, 0.46, 0.58, 0.7, 0.82, 0.9, 0.955],
    angles: [0.8, 1.6, 2.2],
    body: (s, band) => (band === 3 && s < 0.62 ? belly : band === 2 && s < 0.34 ? mid : back),
    fin: (kind, under) => (kind === 'flipper' || (kind === 'fluke' && under) ? belly : back),
    spans: { flipper: [0, 0.12, 0.18, 0.23, 0.3, 0.37, 0.43, 0.5, 0.56, 0.62, 0.68, 0.74, 0.84, 1] },
  },
  sperm: {
    stations: [0.022, 0.07, 0.15, 0.27, 0.34, 0.46, 0.58, 0.7, 0.8, 0.88, 0.955],
    angles: [0.75, 1.55, 2.45],
    body: (s, band, index) => {
      if (band === 3 && s < 0.27) return belly;
      return s > 0.3 && band > 0 && scatter(index) > 0.6 ? mid : back;
    },
    fin: (kind) => (kind === 'jaw' ? belly : back),
  },
  orca: {
    stations: [0.008, 0.05, 0.1, 0.17, 0.3, 0.42, 0.53, 0.63, 0.72, 0.82, 0.955],
    angles: [0.7, 1.25, 1.95],
    body: (s, band, _, half) => {
      if (band === 1 && s > 0.1 && s < 0.17) return belly;
      if (band === 3) return s < 0.72 ? belly : back;
      // 脇の白と鞍は三角 1 枚ずつにする。四角にすると胴を巻く帯に見える
      if (band === 2) return s < 0.1 || (s > 0.6 && s < 0.72 && half === 1) ? belly : back;
      return s > 0.55 && s < 0.62 && half === 1 ? mid : back;
    },
    fin: (kind, under) => (kind === 'fluke' && under ? belly : back),
  },
  narwhal: {
    stations: [0.012, 0.05, 0.13, 0.28, 0.45, 0.6, 0.73, 0.83, 0.9, 0.955],
    angles: [0.75, 1.5, 2.25],
    body: (_, band, index) => {
      if (band === 3) return belly;
      const chance = scatter(index);
      if (band === 2) return chance > 0.7 ? mid : belly;
      return chance > (band === 1 ? 0.75 : 0.9) ? mid : back;
    },
    fin: (_, under) => (under ? mid : back),
  },
};

const SPANS = [0, 0.3, 0.6, 0.85, 1];

interface Face {
  corners: [Vec, Vec, Vec];
  paint: number;
}

interface Out {
  positions: number[];
  fins: number[];
  paint: number[];
}

const volumeOf = (faces: Face[]) =>
  faces.reduce((sum, { corners: [a, b, c] }) => {
    return (
      sum +
      a[0] * (b[1] * c[2] - b[2] * c[1]) -
      a[1] * (b[0] * c[2] - b[2] * c[0]) +
      a[2] * (b[0] * c[1] - b[1] * c[0])
    );
  }, 0);

/** 閉じた部品の面を、外向きに揃えて足す。頂点は面ごとに持つので、色が混ざらない */
function emit(out: Out, faces: Face[], fin: number[]) {
  const inside = volumeOf(faces) < 0;
  for (const { corners, paint } of faces) {
    const [a, b, c] = corners;
    for (const p of inside ? [a, c, b] : [a, b, c]) {
      out.positions.push(...p);
      out.fins.push(...fin);
      out.paint.push(paint);
    }
  }
}

/** 頂点数の同じ輪をつなぎ、両端を 1 点に閉じる。paint は区間と辺の番号から面の色を決める */
function tube(rings: Vec[][], start: Vec, end: Vec, paint: (segment: number, side: number, half: number) => number) {
  const faces: Face[] = [];
  const n = rings[0]!.length;
  for (let k = 0; k < n; k++) {
    const next = (k + 1) % n;
    faces.push({ corners: [start, rings[0]![next]!, rings[0]![k]!], paint: paint(-1, k, 0) });
    faces.push({ corners: [end, rings.at(-1)![k]!, rings.at(-1)![next]!], paint: paint(rings.length - 1, k, 1) });
    for (let i = 0; i + 1 < rings.length; i++) {
      const [a, b, c, d] = [rings[i]![k]!, rings[i]![next]!, rings[i + 1]![next]!, rings[i + 1]![k]!];
      // 左右で対角線を鏡写しにする
      const [first, second]: [Vec, Vec, Vec][] =
        k < n / 2
          ? [
              [a, b, c],
              [a, c, d],
            ]
          : [
              [a, b, d],
              [b, c, d],
            ];
      faces.push({ corners: first!, paint: paint(i, k, 0) }, { corners: second!, paint: paint(i, k, 1) });
    }
  }
  return faces;
}

function body(out: Out, shape: Shape, design: Design) {
  const table = bodyTable(shape);
  const [a, b, c] = design.angles;
  const angles = [0, a, b, c, Math.PI, -c, -b, -a];
  const { stations } = design;
  const rings = stations.map((s) => {
    const section = sectionAt(shape, table, s);
    return angles.map((angle): Vec => [xOf(shape, s), ...sectionPoint(section, angle)]);
  });
  const front = stations[0]!;
  const last = stations.at(-1)!;
  const tip = (s: number, at: number): Vec => [xOf(shape, at), sectionAt(shape, table, s).cy, 0];
  const faces = tube(rings, tip(front, front - shape.nose), tip(last, last + 0.003), (segment, side, half) => {
    const s =
      segment < 0 ? front : segment >= stations.length - 1 ? last : (stations[segment]! + stations[segment + 1]!) / 2;
    const band = side < 4 ? side : 7 - side;
    // 左右で同じ色になる番号
    return design.body(s, band, (segment + 2) * 16 + band * 2 + half, half);
  });
  emit(out, faces, [0, 0, 0, 0]);
}

const WEIGHT: Record<Blade['kind'], number[]> = {
  flipper: [1, 0, 0, 0],
  fluke: [0, 1, 0, 0],
  dorsal: [0, 0, 1, 0],
  jaw: [0, 0, 0, 0],
};

function blade(out: Out, shape: Shape, design: Design, part: Blade, side: 1 | -1) {
  const frame = bladeFrame(shape, part);
  const thinnest = shape.length * 0.004;
  const spans = design.spans?.[part.kind] ?? SPANS;
  const sided = (p: Vec): Vec => [p[0], p[1], side * p[2]];
  const rings = spans.map((n) => {
    const [centre, half, thick, lift] = frame.at(n, thinnest);
    // 前縁、上、後縁、下
    return [
      sided(frame.point(n, centre + half, lift)),
      sided(frame.point(n, centre, lift + thick)),
      sided(frame.point(n, centre - half, lift)),
      sided(frame.point(n, centre, lift - thick)),
    ];
  });
  const tip = (n: number, beyond: number) => {
    const [centre, , , lift] = frame.at(n, thinnest);
    return sided(frame.point(n + beyond / frame.length, centre, lift));
  };
  const faces = tube(rings, tip(0, -thinnest), tip(1, thinnest), (segment, edge) => {
    const n = spans[Math.max(0, Math.min(spans.length - 1, segment))]!;
    return design.fin?.(part.kind, edge >= 2, n) ?? back;
  });
  emit(out, faces, WEIGHT[part.kind]);
}

function octahedron(out: Out, centre: Vec, [rx, ry, rz]: Vec, paint: number, fin = [0, 0, 0, 0]) {
  const [x, y, z] = centre;
  const faces: Face[] = [];
  for (const i of [1, -1]) {
    for (const j of [1, -1]) {
      for (const k of [1, -1]) {
        const corners: [Vec, Vec, Vec] = [
          [x + i * rx, y, z],
          [x, y + j * ry, z],
          [x, y, z + k * rz],
        ];
        faces.push({ corners: i * j * k > 0 ? corners : [corners[0], corners[2], corners[1]], paint });
      }
    }
  }
  emit(out, faces, fin);
}

function tusk(out: Out, shape: Shape) {
  const { length, radius } = shape.tusk!;
  const { origin, axis } = tuskAxis(shape);
  const L = shape.length;
  const at = (t: number): Vec => [0, 1, 2].map((i) => origin[i]! + axis[i]! * t * length * L) as Vec;
  const u: Vec = [-axis[2], 0, axis[0]];
  const scale = 1 / Math.hypot(...u);
  const v: Vec = [axis[1] * u[2] - axis[2] * u[1], axis[2] * u[0] - axis[0] * u[2], axis[0] * u[1] - axis[1] * u[0]];
  const rings = [0, 0.5, 1].map((t) => {
    const r = radius * L * 1.6 * (1 - 0.75 * t) * scale;
    const middle = at(t);
    return Array.from({ length: 4 }, (_, k): Vec => {
      const angle = (Math.PI / 2) * k;
      return [0, 1, 2].map((i) => middle[i]! + r * (u[i]! * Math.cos(angle) + v[i]! * Math.sin(angle))) as Vec;
    });
  });
  emit(out, tube(rings, at(-0.01), at(1.02), () => scar), [0, 0, 0, 1]);
}

/** 面の 1 枚ずつが見える大きさで、種の特徴を形と面の色だけで表すメッシュ */
export function buildLowPolyMesh(species: SpeciesId, variant: string): WhaleMeshData {
  const shape = shapeOf(species, variant);
  const design = DESIGNS[species];
  const L = shape.length;
  const out: Out = { positions: [], fins: [], paint: [] };
  body(out, shape, design);
  for (const part of shape.blades) {
    blade(out, shape, design, part, 1);
    if (part.mirrored) blade(out, shape, design, part, -1);
  }
  for (const { centre: [s, y, z], radii } of shape.bumps) {
    // 小さいこぶは面 1 枚ほどになるように大きくする
    const [rx, ry, rz] = radii.map((r) => Math.max(0.011, r) * L) as Vec;
    for (const side of z === 0 ? [1] : [1, -1]) {
      octahedron(out, [xOf(shape, s), y * L, side * z * L], [rx, ry, rz], back);
    }
  }
  const [eyeS, eyeY] = SPECIES[species].features.eye;
  const size = L * 0.011;
  for (const side of [1, -1]) {
    octahedron(out, [xOf(shape, eyeS), eyeY * L, side * sideAt(shape, eyeS, eyeY)], [size, size, size * 0.6], eye);
  }
  if (shape.tusk) tusk(out, shape);

  const positions = new Float32Array(out.positions);
  const normals = new Float32Array(positions.length);
  for (let t = 0; t < positions.length; t += 9) {
    const u = [0, 1, 2].map((k) => positions[t + 3 + k]! - positions[t + k]!);
    const v = [0, 1, 2].map((k) => positions[t + 6 + k]! - positions[t + k]!);
    const n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
    const length = Math.hypot(...n) || 1;
    for (let corner = 0; corner < 3; corner++) for (let k = 0; k < 3; k++) normals[t + 3 * corner + k] = n[k]! / length;
  }
  return {
    positions,
    normals,
    indices: Uint32Array.from({ length: positions.length / 3 }, (_, i) => i),
    fins: new Float32Array(out.fins),
    paint: new Float32Array(out.paint),
  };
}
