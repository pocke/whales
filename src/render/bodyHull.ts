import { headSwell } from '../whale/headSwell';
import { HEAD_PIVOT, type Individual } from '../whale/individual';
import { bladeFrame, bodyTable, sectionAt, sectionPoint, xOf, type Vec } from '../whale/shape';
import { shapeOf, SPECIES } from '../whale/species';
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
  /** 体の基準点から一番遠い点までの距離 */
  radius: number;
}

/** 胸びれの羽ばたき (whale.ts) が先端を動かす幅の、胸びれの長さに対する比 */
const FLAP = 0.24;
/** 口を開けたときに下あごが回る角度 (rad) */
const JAW_DROP = 0.6;

const smoothstep = (from: number, to: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** open はシロナガスクジラが口を開けている間 */
export function bodyHull(individual: Individual, swell: boolean, open = false): BodyHull {
  const shape = shapeOf(individual.species, individual.variant);
  const L = shape.length;
  const margin = 0.02 * L;
  const points: [number, number, number, number][] = [];
  const pivot = HEAD_PIVOT * L;
  // slack は点の周りに足す上下の余裕
  const mouth = open ? SPECIES[individual.species].features.mouth : null;
  const add = ([x, y, z]: Vec, slack = 0) => {
    if (x > pivot) {
      const t = Math.min(1, (x - pivot) / (0.12 * L));
      const k = 1 + (individual.headScale - 1) * t * t * (3 - 2 * t);
      y *= k;
      z *= k;
      x = pivot + (x - pivot) * individual.headScale;
    }
    const push = (px: number, py: number, pz: number) => {
      const k = swell ? headSwell(px / L) : 1;
      points.push([px, py * k, Math.abs(pz) * k, slack]);
    };
    push(x, y, z);
    // 口を開けると、口の線より下の下あごが下がり、のどが下と横へ膨らむ (whale.ts の iExtra.x)
    const s = 0.5 - x / L;
    if (!mouth || s > 0.56 || y / L > mouth[0]![1]) return;
    let [jx, jy] = [x, y];
    if (s < 0.25) {
      const [hingeS, hingeY] = mouth.at(-1)!;
      const [dx, dy] = [x - (0.5 - hingeS) * L, y - hingeY * L];
      const [cos, sin] = [Math.cos(-JAW_DROP), Math.sin(-JAW_DROP)];
      jx = (0.5 - hingeS) * L + cos * dx - sin * dy;
      jy = hingeY * L + sin * dx + cos * dy;
      push(jx, jy, z);
    }
    const pouch = smoothstep(0.08, 0.24, s) * (1 - smoothstep(0.3, 0.56, s));
    push(jx, jy - pouch * L * 0.07, z * (1 + pouch * 0.75));
  };

  const table = bodyTable(shape);
  for (let i = 0; i <= 60; i++) {
    const s = i / 60;
    const section = sectionAt(shape, table, s);
    for (let j = 0; j <= 12; j++) add([xOf(shape, s), ...sectionPoint(section, (j / 12) * Math.PI)]);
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
  let radius = 0;
  for (const [x, y, z, slack] of points) {
    radius = Math.max(radius, Math.hypot(x, Math.abs(y) + slack, z) + margin);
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
  return { xMin, xMax, slices, radius };
}
