import { bladeFrame, xOf, type Shape } from '../whale/shape';
import { tuskAxis } from '../whale/tusk';

type Point = [number, number];

const STEPS = 12;
/** 尾びれは横に広がるので、真横からは見えない。形が分かるように少し立てて描く */
const FLUKE_TILT = 0.45;

/** 横から見た輪郭。メートルで、x が前、y が上 */
export function whaleOutline(shape: Shape, tusk = 1): Point[][] {
  const L = shape.length;
  const row = (index: 1 | 2) => shape.body.map((r): Point => [xOf(shape, r[0]), r[index] * L]);
  const outlines = [[...row(1), ...row(2).reverse()]];
  for (const blade of shape.blades) {
    const frame = bladeFrame(shape, blade);
    const edge = (side: 1 | -1) =>
      Array.from({ length: STEPS + 1 }, (_, i): Point => {
        const n = i / STEPS;
        const [mid, half] = frame.at(n, 0);
        const [x, y, z] = frame.point(n, mid + side * half, 0);
        return [x, blade.kind === 'fluke' ? y + z * FLUKE_TILT : y];
      });
    outlines.push([...edge(1), ...edge(-1).reverse()]);
  }
  if (shape.tusk) {
    const { origin, axis } = tuskAxis(shape);
    const length = shape.tusk.length * L * tusk;
    const radius = shape.tusk.radius * L;
    outlines.push([
      [origin[0], origin[1] + radius],
      [origin[0] + axis[0] * length, origin[1] + axis[1] * length],
      [origin[0], origin[1] - radius],
    ]);
  }
  return outlines;
}
