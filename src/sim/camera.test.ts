import { describe, expect, it } from 'vitest';
import { applyCameraLook, cameraScaleFor, createCamera, stepCamera, zoomCamera, type CameraInput, type CameraState } from './camera';
import { createWhale, forwardVector, NO_CONTROLS, stepWhale, type WhaleState } from './flight';
import { TAIL_LAG } from './kick';

const sea = () => 0;
const follow: CameraInput = { freeLook: false, title: false };

function run(camera: CameraState, whale: WhaleState, seconds: number, input = follow) {
  for (let i = 0; i < seconds * 60; i++) stepCamera(camera, whale, input, 1 / 60, sea);
}

const cameraRight = (c: CameraState) => {
  const x = c.target.x - c.position.x;
  const z = c.target.z - c.position.z;
  const length = Math.hypot(x, z);
  return { x: -z / length, z: x / length };
};

const offset = (c: CameraState, w: WhaleState) => ({
  x: c.position.x - w.position.x,
  y: c.position.y - w.position.y,
  z: c.position.z - w.position.z,
});

describe('camera', () => {
  it('sits behind and above the whale', () => {
    const whale = createWhale();
    const camera = createCamera(whale);
    run(camera, whale, 1);
    const o = offset(camera, whale);
    expect(o.x).toBeLessThan(-20);
    expect(o.y).toBeGreaterThan(3);
    expect(o.z).toBeCloseTo(0, 5);
  });

  it('follows a turn with a delay', () => {
    const whale = createWhale();
    const camera = createCamera(whale);
    whale.yaw = 1;
    run(camera, whale, 0.1);
    expect(camera.yaw).toBeGreaterThan(0);
    expect(camera.yaw).toBeLessThan(0.5);
    run(camera, whale, 6);
    expect(camera.yaw).toBeCloseTo(1, 2);
  });

  it('shows a right turn (D) moving toward the right side of the screen', () => {
    const whale = createWhale();
    const camera = createCamera(whale);
    run(camera, whale, 1);
    const right = cameraRight(camera);
    for (let i = 0; i < 90; i++) stepWhale(whale, { ...NO_CONTROLS, turn: 1 }, 1 / 60, sea);
    const f = forwardVector(whale.yaw, whale.pitch);
    expect(f.x * right.x + f.z * right.z).toBeGreaterThan(0.2);
  });

  it('changes distance with the wheel within limits', () => {
    const whale = createWhale();
    const camera = createCamera(whale);
    const before = camera.targetDistance;
    zoomCamera(camera, 0.1);
    expect(camera.targetDistance).toBeCloseTo(before * Math.exp(0.1));
    zoomCamera(camera, 100);
    expect(camera.targetDistance).toBe(90);
    zoomCamera(camera, -100);
    expect(camera.targetDistance).toBe(16);
  });

  it('looks around while free-looking and swings back behind on release', () => {
    const whale = createWhale();
    const camera = createCamera(whale);
    applyCameraLook(camera, Math.PI / 2, 0);
    run(camera, whale, 2, { freeLook: true, title: false });
    expect(Math.abs(offset(camera, whale).z)).toBeGreaterThan(20);
    expect(whale.targetYaw).toBe(0);
    run(camera, whale, 4);
    expect(offset(camera, whale).z).toBeCloseTo(0, 1);
  });

  it('views the whale from the front side on the title screen', () => {
    const whale = createWhale();
    const camera = createCamera(whale);
    run(camera, whale, 4, { freeLook: false, title: true });
    const o = offset(camera, whale);
    expect(o.x).toBeGreaterThan(5);
    expect(Math.abs(o.z)).toBeGreaterThan(5);
  });

  it('swings to the title view the short way round', () => {
    const whale = createWhale();
    const camera = createCamera(whale);
    applyCameraLook(camera, 3, 0);
    stepCamera(camera, whale, { freeLook: false, title: true }, 0.1, sea);
    expect(Math.abs(camera.lookYaw)).toBeGreaterThan(3);
  });

  it('does not go below the floor', () => {
    const whale = createWhale(12);
    const camera = createCamera(whale);
    applyCameraLook(camera, 0, 10);
    run(camera, whale, 2, { freeLook: true, title: false });
    expect(camera.position.y).toBeGreaterThanOrEqual(2);
  });

  it('keeps the humpback framing and scales with the body length', () => {
    expect(cameraScaleFor(14)).toBe(1);
    expect(cameraScaleFor(26)).toBeGreaterThan(1.4);
    // 体長に比例させるより緩く寄せる
    expect(cameraScaleFor(4.6)).toBeGreaterThan(4.6 / 14);
    expect(cameraScaleFor(4.6)).toBeLessThan(0.6);
  });

  it('multiplies the whole offset by the scale, including a zoomed distance', () => {
    const whale = createWhale();
    const normal = createCamera(whale);
    const small = createCamera(whale, 0.5);
    for (const camera of [normal, small]) {
      zoomCamera(camera, 0.5);
      run(camera, whale, 3);
    }
    for (const axis of ['x', 'y', 'z'] as const) {
      expect(offset(small, whale)[axis]).toBeCloseTo(offset(normal, whale)[axis] * 0.5, 6);
    }
  });
});

describe('while dashing', () => {
  it('falls a little behind the whale', () => {
    const whale = createWhale(500);
    const away = () => {
      const camera = createCamera(whale);
      run(camera, whale, 1);
      const { x, y, z } = offset(camera, whale);
      return Math.hypot(x, y, z);
    };
    const usual = away();
    whale.dash = 1;
    expect(away()).toBeGreaterThan(usual * 1.15);
    expect(away()).toBeLessThan(usual * 1.35);
  });

  it('lags a little more on each push of the tail, unless less motion is asked for', () => {
    const whale = createWhale(500);
    const away = (calm: boolean) => {
      const camera = createCamera(whale);
      run(camera, whale, 1, { ...follow, calm });
      const { x, y, z } = offset(camera, whale);
      return Math.hypot(x, y, z);
    };
    const usual = away(false);
    whale.kick.amount = 1;
    // 打ち下ろしの真ん中
    whale.swimPhase = TAIL_LAG + Math.PI;
    expect(away(false)).toBeGreaterThan(usual * 1.03);
    expect(away(false)).toBeLessThan(usual * 1.08);
    expect(away(true)).toBeCloseTo(usual);
  });
});
