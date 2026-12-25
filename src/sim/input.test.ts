import { describe, expect, it } from 'vitest';
import { createCamera } from './camera';
import { createWhale } from './flight';
import { applyPlayerInput, IDLE_INPUT, tuneInput } from './input';

const apply = (input: Partial<typeof IDLE_INPUT>) => {
  const whale = createWhale();
  whale.idleTime = 30;
  const camera = createCamera(whale);
  applyPlayerInput(whale, camera, { ...IDLE_INPUT, ...input });
  return { whale, camera };
};

describe('applyPlayerInput', () => {
  it('steers the whale and leaves the camera alone', () => {
    const { whale, camera } = apply({ steerYaw: 0.2, steerPitch: 0.1 });
    expect(whale.targetYaw).toBeCloseTo(0.2);
    expect(whale.targetPitch).toBeCloseTo(0.1);
    expect(camera.lookYaw).toBe(0);
  });

  it('turns the camera when looking around, without steering', () => {
    const { whale, camera } = apply({ lookingAround: true, lookYaw: 0.5 });
    expect(camera.lookYaw).toBeCloseTo(0.5);
    expect(whale.targetYaw).toBe(0);
  });

  it.each([[{ lookingAround: true }], [{ zoom: 0.1 }], [{ steerYaw: 0.1 }]])(
    'counts %o as input, so the whale does not go idle',
    (input) => {
      expect(apply(input).whale.idleTime).toBe(0);
    },
  );

  it('keeps the idle time when nothing happens', () => {
    expect(apply({}).whale.idleTime).toBe(30);
  });

  it('changes the camera distance', () => {
    const { camera } = apply({ zoom: 0.1 });
    expect(camera.targetDistance).toBeCloseTo(30 * Math.exp(0.1));
  });
});

describe('tuneInput', () => {
  const input = { ...IDLE_INPUT, steerYaw: 1, steerPitch: 1, lookYaw: 1, lookPitch: 1, zoom: 1, turn: 1, climb: 1 };

  it('scales how far a mouse or a finger turns, and nothing else', () => {
    expect(tuneInput(input, 2, false)).toEqual({ ...input, steerYaw: 2, steerPitch: 2, lookYaw: 2, lookPitch: 2 });
  });

  it('inverts up and down of the drag but not of the climb control', () => {
    expect(tuneInput(input, 1, true)).toEqual({ ...input, steerPitch: -1, lookPitch: -1 });
  });
});
