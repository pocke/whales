import { describe, expect, it } from 'vitest';
import { createGestures, poseAt, spiral, startGesture, twist } from './gesture';

const STILL = { yaw: 0, pitch: 0, roll: 0, right: 0, up: 0 };

describe('gestures', () => {
  it('leaves a body which has none as it is', () => {
    expect(poseAt(createGestures(), {}, 5)).toEqual(STILL);
  });

  it.each([
    ['spiral', spiral()],
    ['twist', twist()],
  ])('starts and ends a %s without a jump', (_, gesture) => {
    const gestures = createGestures();
    const body = {};
    startGesture(gestures, body, gesture, 10);
    expect(poseAt(gestures, body, 9.9)).toEqual(STILL);
    let previous = poseAt(gestures, body, 10);
    for (let t = 10; t <= 11 + gesture.duration; t += 1 / 60) {
      const pose = poseAt(gestures, body, t);
      expect(Math.abs(Math.atan2(Math.sin(pose.roll - previous.roll), Math.cos(pose.roll - previous.roll)))).toBeLessThan(0.2);
      expect(Math.hypot(pose.right - previous.right, pose.up - previous.up)).toBeLessThan(1);
      previous = pose;
    }
    expect(previous).toEqual(STILL);
  });

  it('turns the body over on the way', () => {
    const gestures = createGestures();
    const body = {};
    startGesture(gestures, body, spiral(), 0);
    const half = poseAt(gestures, body, spiral().duration / 2);
    expect(Math.abs(half.roll)).toBeGreaterThan(2.5);
    expect(half.up).toBeGreaterThan(6);
    // 後ろから追うカメラの画面から出ない高さ
    expect(half.up).toBeLessThan(11);
  });
});
