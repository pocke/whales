import { headSwell } from '../whale/headSwell';
import { HEAD_PIVOT, type Individual } from '../whale/individual';
import { bladeFrame, bodyTable, sectionAt, sectionPoint, xOf, type Vec } from '../whale/shape';
import { shapeOf } from '../whale/species';
import { tuskAxis } from '../whale/tusk';

export const HULL_SLICES = 16;

/**
 * 体を前後に等分した各区間の [下端, 上端, 横幅の半分]。しなる前のメッシュの座標 (m)。
 * 画面全体の加工が、画素がクジラの体かを深度から見分けるのに使う
 */
export interface BodyHull {
  xMin: number;
  xMax: number;
  slices: [number, number, number][];
}

export function hullContains({ xMin, xMax, slices }: BodyHull, [x, y, z]: Vec) {
  const slice = slices[Math.floor(((x - xMin) / (xMax - xMin)) * HULL_SLICES)];
  return slice !== undefined && y >= slice[0] && y <= slice[1] && Math.abs(z) <= slice[2];
}

/** 胸びれの羽ばたき (whale.ts) が先端を動かす幅の、胸びれの長さに対する比 */
const FLAP = 0.24;

export function bodyHull(individual: Individual, swell: boolean): BodyHull {
  const shape = shapeOf(individual.species, individual.variant);
  const L = shape.length;
  const margin = 0.02 * L;
  const points: [number, number, number, number][] = [];
  const pivot = HEAD_PIVOT * L;
  // slack は点の周りに足す上下の余裕
  const add = ([x, y, z]: Vec, slack = 0) => {
    if (x > pivot) {
      const t = Math.min(1, (x - pivot) / (0.12 * L));
      const k = 1 + (individual.headScale - 1) * t * t * (3 - 2 * t);
      y *= k;
      z *= k;
      x = pivot + (x - pivot) * individual.headScale;
    }
    const k = swell ? headSwell(x / L) : 1;
    points.push([x, y * k, Math.abs(z) * k, slack]);
  };

  const table = bodyTable(shape);
  for (let i = 0; i <= 120; i++) {
    const s = i / 120;
    const section = sectionAt(shape, table, s);
    for (let j = 0; j <= 16; j++) add([xOf(shape, s), ...sectionPoint(section, (j / 16) * Math.PI)]);
  }
  for (const blade of shape.blades) {
    const frame = bladeFrame(shape, blade);
    const slack = blade.kind === 'flipper' ? FLAP * frame.length : 0;
    for (let i = 0; i <= 24; i++) {
      const n = i / 24;
      const [centre, half, thick, lift] = frame.at(n, 0);
      for (const c of [-half, 0, half]) {
        for (const h of [-thick, thick]) {
          const point = frame.point(n, centre + c, lift + h);
          add(point, slack);
          if (blade.kind === 'dorsal') {
            const rise = n * frame.length * individual.dorsalHeight;
            add([point[0] - rise * individual.dorsalLean, point[1] + n * frame.length * (individual.dorsalHeight - 1), point[2]]);
          }
        }
      }
    }
  }
  for (const { centre, radii } of shape.bumps) {
    for (const sx of [-1, 0, 1]) {
      for (const sy of [-1, 0, 1]) {
        add([xOf(shape, centre[0]) + sx * radii[0] * L, (centre[1] + sy * radii[1]) * L, (Math.abs(centre[2]) + radii[2]) * L]);
      }
    }
  }
  if (shape.tusk) {
    const { origin, axis } = tuskAxis(shape);
    for (let i = 0; i <= 40; i++) {
      const t = (i / 40) * shape.tusk.length * L * 1.01;
      add(origin.map((v, k) => v + axis[k]! * t) as Vec, shape.tusk.radius * L);
    }
  }

  let xMin = Infinity;
  let xMax = -Infinity;
  for (const [x] of points) {
    xMin = Math.min(xMin, x);
    xMax = Math.max(xMax, x);
  }
  xMin -= margin;
  xMax += margin;
  const step = (xMax - xMin) / HULL_SLICES;
  const slices = Array.from({ length: HULL_SLICES }, (): [number, number, number] => [Infinity, -Infinity, 0]);
  for (const [x, y, z, slack] of points) {
    const reach = margin + step * 0.5;
    const from = Math.max(0, Math.floor((x - reach - xMin) / step));
    const to = Math.min(HULL_SLICES - 1, Math.floor((x + reach - xMin) / step));
    for (let i = from; i <= to; i++) {
      const slice = slices[i]!;
      slice[0] = Math.min(slice[0], y - slack - margin);
      slice[1] = Math.max(slice[1], y + slack + margin);
      slice[2] = Math.max(slice[2], z + margin);
    }
  }
  return { xMin, xMax, slices };
}
