import { describe, expect, it } from 'vitest';
import { TREE_KINDS } from '../sim/forest';
import { farShape, grassShape, treeShape } from './forestShapes';
import { STYLES } from './style';

const triangles = (geometry: { getAttribute(name: string): { count: number } }) => geometry.getAttribute('position').count / 3;

describe('treeShape', () => {
  it.each(STYLES.flatMap((style) => TREE_KINDS.map((kind) => [style, kind] as const)))(
    'fits a unit of height with a small mesh: %s %s',
    (style, kind) => {
      const geometry = treeShape(style, kind);
      geometry.computeBoundingBox();
      const { min, max } = geometry.boundingBox!;
      expect(max.y).toBeGreaterThan(0.85);
      expect(max.y).toBeLessThanOrEqual(1.1);
      // 坂に立っても根元が浮かないように、幹は地面の下まで伸びる
      if (kind !== 'shrub') expect(min.y).toBeLessThan(-0.1);
      expect(triangles(geometry)).toBeGreaterThan(8);
      expect(triangles(geometry)).toBeLessThanOrEqual(130);
      expect(geometry.getAttribute('crown').count).toBe(geometry.getAttribute('position').count);
    },
  );

  it('keeps the far shape and the grass tuft smaller still', () => {
    expect(triangles(farShape())).toBe(12);
    expect(triangles(grassShape())).toBeLessThanOrEqual(8);
  });
});
