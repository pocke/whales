import { describe, expect, it } from 'vitest';
import { TREE_KINDS } from '../sim/forest';
import { farShape, grassShape, treeShape } from './forestShapes';
import { STYLES, type StyleId } from './style';

const triangles = (geometry: { getAttribute(name: string): { count: number } }) => geometry.getAttribute('position').count / 3;

/** 頂点シェーダーがカメラに向けて広げる分も含めた、上下の端 */
function extent(geometry: ReturnType<typeof treeShape>) {
  const position = geometry.getAttribute('position');
  const puff = geometry.getAttribute('puff');
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < position.count; i++) {
    min = Math.min(min, position.getY(i) - puff.getZ(i));
    max = Math.max(max, position.getY(i) + puff.getZ(i));
  }
  return { min, max };
}

describe('treeShape', () => {
  it.each(STYLES.flatMap((style) => TREE_KINDS.map((kind) => [style, kind] as const)))(
    'fits a unit of height with a small mesh: %s %s',
    (style, kind) => {
      const geometry = treeShape(style, kind);
      const { min, max } = extent(geometry);
      expect(max).toBeGreaterThan(0.85);
      expect(max).toBeLessThanOrEqual(1.15);
      // 坂に立っても根元が浮かないように、幹は地面の下まで伸びる
      if (kind !== 'shrub') expect(min).toBeLessThan(-0.08);
      expect(triangles(geometry)).toBeGreaterThan(2);
      expect(triangles(geometry)).toBeLessThanOrEqual(130);
    },
  );

  it.each(['pictureBook', 'watercolor', 'realistic'] as StyleId[])('makes the crown of broad leaves from puffs facing the camera: %s', (style) => {
    const puff = treeShape(style, 'broadleaf').getAttribute('puff');
    expect(Math.max(...Array.from({ length: puff.count }, (_, i) => puff.getZ(i)))).toBeGreaterThan(0.1);
  });

  it('makes a low poly crown from solid faces', () => {
    const puff = treeShape('lowPoly', 'broadleaf').getAttribute('puff');
    expect(Array.from({ length: puff.count }, (_, i) => puff.getZ(i)).every((r) => r === 0)).toBe(true);
  });

  it('keeps the far shapes and the grass tuft smaller still', () => {
    for (const style of STYLES) expect(triangles(farShape(style))).toBeLessThanOrEqual(12);
    expect(triangles(grassShape())).toBeLessThanOrEqual(8);
  });
});
