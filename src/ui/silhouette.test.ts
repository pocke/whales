import { describe, expect, it } from 'vitest';
import { shapeOf } from '../whale/species';
import { whaleOutline } from './silhouette';

const bounds = (species: 'blue' | 'orca' | 'narwhal', variant: string) => {
  const points = whaleOutline(shapeOf(species, variant)).flat();
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  return { length: Math.max(...xs) - Math.min(...xs), top: Math.max(...ys) };
};

describe('whaleOutline', () => {
  it('is as long as the whale', () => {
    expect(bounds('blue', 'adult').length).toBeCloseTo(shapeOf('blue', 'adult').length, 0);
  });

  it('shows the tall dorsal fin of a male orca', () => {
    expect(bounds('orca', 'male').top).toBeGreaterThan(bounds('orca', 'female').top + 0.5);
  });

  it('includes the tusk of a male narwhal', () => {
    expect(bounds('narwhal', 'male').length).toBeGreaterThan(bounds('narwhal', 'female').length + 1.5);
  });

  it('draws the tusk as long as that of the individual', () => {
    const shape = shapeOf('narwhal', 'male');
    const length = (tusk: number) => Math.max(...whaleOutline(shape, tusk).flat().map(([x]) => x));
    expect(length(1) - length(0.5)).toBeCloseTo((shape.tusk!.length * shape.length) / 2, 0);
  });
});
