import { describe, expect, it } from 'vitest';
import { cameraScaleFor, createCamera } from './camera';
import { createWhale } from './flight';
import { adjustPhotoView, photoCamera, photoViewFrom } from './photoCamera';

const flat = () => 0;

describe('photoCamera', () => {
  const whale = createWhale(100);
  const camera = createCamera(whale);

  it('starts from exactly where the chasing camera was', () => {
    const { position, target } = photoCamera(photoViewFrom(camera, whale, 14), whale, flat);
    for (const axis of ['x', 'y', 'z'] as const) {
      expect(position[axis]).toBeCloseTo(camera.position[axis], 6);
      expect(target[axis]).toBeCloseTo(camera.target[axis], 6);
    }
  });

  it.each([4.6, 26])('starts from exactly where the chasing camera was with a whale of %f m', (length) => {
    const chasing = createCamera(whale, cameraScaleFor(length));
    const { position, target } = photoCamera(photoViewFrom(chasing, whale, length), whale, flat);
    for (const axis of ['x', 'y', 'z'] as const) {
      expect(position[axis]).toBeCloseTo(chasing.position[axis], 6);
      expect(target[axis]).toBeCloseTo(chasing.target[axis], 6);
    }
  });

  // 原点から体の先までは体長の半分
  it.each([
    [4.6, 6],
    [26, 16],
  ])('comes close to a whale of %f m without getting into it', (length, nearest) => {
    const view = photoViewFrom(createCamera(whale, cameraScaleFor(length)), whale, length);
    const { distance } = adjustPhotoView(view, { distance: -1000 });
    expect(distance).toBeGreaterThan(length / 2 + 2);
    expect(distance).toBeLessThanOrEqual(nearest);
  });

  it('circles the whale at the same distance', () => {
    const view = adjustPhotoView(photoViewFrom(camera, whale, 14), { yaw: 2 });
    const { position, target } = photoCamera(view, whale, flat);
    expect(Math.hypot(position.x - target.x, position.y - target.y, position.z - target.z)).toBeCloseTo(view.distance, 6);
    expect(position.x).not.toBeCloseTo(camera.position.x, 0);
  });

  it('keeps every value in range', () => {
    const view = adjustPhotoView(photoViewFrom(camera, whale, 14), {
      yaw: 100,
      pitch: -100,
      distance: 1000,
      height: 1000,
      zoom: 1000,
      roll: -100,
    });
    expect(view.yaw).toBeGreaterThanOrEqual(-Math.PI);
    expect(view.yaw).toBeLessThanOrEqual(Math.PI);
    expect(view).toMatchObject({ pitch: -1.4, distance: 200, height: 40, zoom: 4, roll: -Math.PI / 2 });
  });

  it('does not sink into the ground or the sea', () => {
    const low = createWhale(12);
    const view = adjustPhotoView(photoViewFrom(createCamera(low), low, 14), { pitch: 100, height: -100, distance: 100 });
    expect(photoCamera(view, low, flat).position.y).toBeGreaterThanOrEqual(5);
  });

  it('does not look at a point under the ground', () => {
    const low = createWhale(12);
    const view = adjustPhotoView(photoViewFrom(createCamera(low), low, 14), { height: -100 });
    expect(photoCamera(view, low, flat).target.y).toBeGreaterThanOrEqual(1);
  });

  it('clears a slope which rises right beside the camera', () => {
    const view = photoViewFrom(camera, whale, 14);
    const { position } = photoCamera(view, whale, flat);
    const slope = (x: number) => (x < position.x - 1 ? 500 : 0);
    expect(photoCamera(view, whale, slope).position.y).toBeGreaterThan(500);
  });
});
