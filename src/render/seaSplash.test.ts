import { describe, expect, it } from 'vitest';
import { createWaterFx, stepWaterFx, type Body } from '../sim/waterFx';
import { createSeaSplash, writeSeaSplash } from './seaSplash';

const body = (id: number, x: number, y: number): Body => ({ id, x, y, z: 0, vy: -12, length: 14, yaw: 0, pitch: 0, speed: 8 });

describe('writeSeaSplash', () => {
  it('keeps the pattern of a mark when another mark appears before it', () => {
    const fx = createWaterFx();
    const uniforms = createSeaSplash('watercolor');
    const origin = { x: 0, z: 0 };
    for (let x = 0; x < 40; x += 1.6) stepWaterFx(fx, [body(1, x, 0.3)], 0.2);
    const seeds = () => {
      writeSeaSplash(uniforms, fx, origin);
      return new Map(Array.from({ length: uniforms.splashCount.value }, (_, i) => [uniforms.splashAt.value[i]!.x, uniforms.splashForm.value[i]!.w]));
    };
    const before = seeds();
    stepWaterFx(fx, [body(1, 40, 0.3), body(2, 500, 1)], 0.2);
    stepWaterFx(fx, [body(1, 41, 0.3), body(2, 500, -1)], 0.2);
    const after = seeds();

    expect(before.size).toBeGreaterThan(2);
    expect(new Set(before.values()).size).toBe(before.size);
    for (const [x, seed] of before) expect(after.get(x)).toBe(seed);
  });
});
