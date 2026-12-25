import { loft, type Geometry, type Ring } from './loft';
import { add, cross, normalize, scale, xOf, type Shape, type Vec } from './shape';

const STRANDS = 2;
/** らせんが 1 周する長さ (体長比) */
const PITCH = 0.07;
const GROOVE = 0.28;

export function tuskAxis(shape: Shape) {
  const { root, direction } = shape.tusk!;
  const [s, y, z] = root;
  const origin: Vec = [xOf(shape, s), y * shape.length, z * shape.length];
  const axis = normalize(direction);
  return { origin, axis };
}

/**
 * 軸に沿った溝は、先端へ向かって右手系で負の向きに回る (左巻き)。
 * grooves が false の粗いメッシュでは溝を省く
 */
export function addTusk(out: Geometry, shape: Shape, sides: number, stations: number, grooves: boolean): void {
  const { length, radius } = shape.tusk!;
  const { origin, axis } = tuskAxis(shape);
  const u = normalize(cross(axis, [0, 1, 0]));
  const v = cross(axis, u);
  const L = shape.length;
  const fin = [0, 0, 0, 1];
  const centre = (t: number) => add(origin, scale(axis, t * length * L));
  const ringAt = (i: number): Ring => {
    const t = i / stations;
    const r = radius * L * (1 - 0.8 * t);
    const twist = (-2 * Math.PI * t * length) / PITCH;
    const points = Array.from({ length: sides }, (_, k): Vec => {
      const angle = (2 * Math.PI * k) / sides;
      const g = grooves ? 1 + GROOVE * Math.cos(STRANDS * (angle - twist)) : 1;
      return add(centre(t), add(scale(u, r * g * Math.cos(angle)), scale(v, r * g * Math.sin(angle))));
    });
    return { points, fin };
  };
  const rings = Array.from({ length: stations + 1 }, (_, i) => ringAt(i));
  loft(out, rings, { points: [centre(-0.01)], fin }, { points: [centre(1.008)], fin });
}
