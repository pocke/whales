import { bladeFrame, bodyTable, sectionAt, sectionPoint, xOf, type Blade, type Bump, type Shape, type Vec } from './shape';

export interface Geometry {
  positions: number[];
  indices: number[];
  /** 頂点ごとに [胸びれ, 尾びれ, 背びれ, 牙] */
  fins: number[];
}

export const emptyGeometry = (): Geometry => ({ positions: [], indices: [], fins: [] });

export interface Ring {
  /** 角度の順に一周する点 */
  points: Vec[];
  fin: number[];
}

/** 頂点数の違う輪を順につなぎ、両端を 1 点に閉じた立体を out に加える */
export function loft(out: Geometry, rings: Ring[], start: Ring, end: Ring): void {
  const firstIndex = out.indices.length;
  const push = (p: Vec, fin: number[]) => {
    out.positions.push(...p);
    out.fins.push(...fin);
    return out.positions.length / 3 - 1;
  };
  const ids = [start, ...rings, end].map((ring) => ring.points.map((p) => push(p, ring.fin)));
  for (let r = 0; r + 1 < ids.length; r++) {
    const a = ids[r];
    const b = ids[r + 1];
    const n = a.length > 1 ? a.length : 0;
    const m = b.length > 1 ? b.length : 0;
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && (j >= m || (i + 1) * m <= (j + 1) * n)) {
        out.indices.push(a[i % a.length], a[(i + 1) % a.length], b[j % b.length]);
        i++;
      } else {
        out.indices.push(a[i % a.length], b[(j + 1) % b.length], b[j % b.length]);
        j++;
      }
    }
  }

  // 輪の回る向きと進む向きで面の表裏が決まるので、体積の符号で外向きに揃える
  let volume = 0;
  const p = out.positions;
  for (let t = firstIndex; t < out.indices.length; t += 3) {
    const [a, b, c] = [out.indices[t] * 3, out.indices[t + 1] * 3, out.indices[t + 2] * 3];
    volume +=
      p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) -
      p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) +
      p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  if (volume < 0) {
    for (let t = firstIndex; t < out.indices.length; t += 3) {
      [out.indices[t + 1], out.indices[t + 2]] = [out.indices[t + 2], out.indices[t + 1]];
    }
  }
}

/** 左右対称になるように、角度 0 と π に必ず頂点を置く */
const ringCount = (perimeter: number, edge: number) => Math.max(4, 2 * Math.round(perimeter / edge / 2));

const around = (count: number) => Array.from({ length: count }, (_, k) => (2 * Math.PI * k) / count);

function body(out: Geometry, shape: Shape, edge: number) {
  const table = bodyTable(shape);
  const L = shape.length;
  const front = table[0][0];
  const back = table[table.length - 1][0];
  const count = Math.ceil(((back - front) * L) / edge);
  const ringAt = (s: number, shrink = 1, at = s): Ring => {
    const section = sectionAt(shape, table, s);
    const { cy, up, side } = section;
    const n = ringCount(Math.PI * (up + side) * shrink, edge);
    const points = around(n).map((angle): Vec => {
      const [y, z] = sectionPoint(section, angle);
      return [xOf(shape, at), cy + (y - cy) * shrink, z * shrink];
    });
    return { points, fin: [0, 0, 0, 0] };
  };
  const rings = Array.from({ length: count + 1 }, (_, i) => ringAt(front + ((back - front) * i) / count));
  if (shape.nose * L > edge * 0.5) rings.unshift(ringAt(front, 0.7, front - shape.nose * 0.7));
  const tip = (s: number, at: number): Ring => ({
    points: [[xOf(shape, at), sectionAt(shape, table, s).cy, 0]],
    fin: [0, 0, 0, 0],
  });
  loft(out, rings, tip(front, front - shape.nose), tip(back, back + 0.003));
}

const WEIGHT: Record<Blade['kind'], number[]> = {
  flipper: [1, 0, 0, 0],
  fluke: [0, 1, 0, 0],
  dorsal: [0, 0, 1, 0],
  jaw: [0, 0, 0, 0],
};

function blade(out: Geometry, shape: Shape, part: Blade, edge: number, minThickness: number, side: 1 | -1) {
  const frame = bladeFrame(shape, part);
  const whole = part.mirrored === true && part.root[2] === 0;
  const knobs = (part.knobs?.length ?? 0) + (part.serration?.[1] ?? 0);
  const count = Math.max(3, Math.ceil(frame.length / edge), edge < shape.length / 30 ? knobs * 3 : 0);
  const stations = whole ? 2 * count : count;
  const ringAt = (i: number): Ring => {
    const t = whole ? i / count - 1 : i / count;
    const n = Math.abs(t);
    const [mid, half, thick, lift] = frame.at(n, minThickness);
    const points = around(ringCount(4 * half, edge)).map((angle): Vec => {
      const p = frame.point(n, mid + half * Math.cos(angle), lift + thick * Math.sin(angle));
      return [p[0], p[1], whole ? (t < 0 ? -p[2] : p[2]) : side * p[2]];
    });
    return { points, fin: WEIGHT[part.kind] };
  };
  const rings = Array.from({ length: stations + 1 }, (_, i) => ringAt(i));
  const tip = (t: number, beyond: number): Ring => {
    const n = Math.abs(t);
    const [mid, , , lift] = frame.at(n, minThickness);
    const p = frame.point(n + beyond / frame.length, mid, lift);
    return { points: [[p[0], p[1], whole ? Math.sign(t) * p[2] : side * p[2]]], fin: WEIGHT[part.kind] };
  };
  const [, half, thick] = frame.at(1, minThickness);
  const endSize = Math.min(half, thick, edge);
  loft(out, rings, whole ? tip(-1, endSize) : tip(0, -minThickness), tip(1, endSize));
}

function bump(out: Geometry, shape: Shape, part: Bump, edge: number, minThickness: number, side: 1 | -1) {
  const L = shape.length;
  const [s, y, z] = part.centre;
  const [rx, ry, rz] = part.radii.map((r) => Math.max(minThickness, r * L));
  const count = Math.max(2, Math.ceil((Math.PI * rx) / edge));
  const ringAt = (t: number, points: number): Ring => ({
    points: around(points).map((angle): Vec => {
      const r = Math.sin(Math.PI * t);
      return [
        xOf(shape, s) - rx * Math.cos(Math.PI * t),
        y * L + ry * r * Math.cos(angle),
        side * (z * L + rz * r * Math.sin(angle)),
      ];
    }),
    fin: [0, 0, 0, 0],
  });
  const n = ringCount(Math.PI * (ry + rz), edge);
  const rings = Array.from({ length: count - 1 }, (_, i) => ringAt((i + 1) / count, n));
  loft(out, rings, ringAt(0, 1), ringAt(1, 1));
}

/** SDF を使わずに断面を並べて作る。面の大きさが edge に揃い、ヒレの先が途切れない */
export function loftShape(shape: Shape, edge: number, minThickness: number): Geometry {
  const out = emptyGeometry();
  body(out, shape, edge);
  for (const part of shape.blades) {
    blade(out, shape, part, edge, minThickness, 1);
    if (part.mirrored && part.root[2] !== 0) blade(out, shape, part, edge, minThickness, -1);
  }
  // 面より小さいこぶは、粗いメッシュではちらつくだけなので省く
  for (const part of shape.bumps.filter((b) => Math.max(...b.radii) * shape.length > edge * 0.3)) {
    bump(out, shape, part, edge, minThickness, 1);
    if (part.centre[2] !== 0) bump(out, shape, part, edge, minThickness, -1);
  }
  return out;
}
