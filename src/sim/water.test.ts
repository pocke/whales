import { describe, expect, it } from 'vitest';
import { bodyPitch, createWhale, NO_CONTROLS, stepWhale, type Controls, type FloorHeight, type WhaleState } from './flight';
import { cameraFloorAt, cameraHeight, immersion } from './water';

const sea: FloorHeight = () => -200;
const land: FloorHeight = () => 30;

/** 跳ねたら向きを水平へ戻して、弧を描かせる */
function level(whale: WhaleState) {
  if (whale.leap) whale.targetPitch = 0;
}

function swim(whale: WhaleState, seconds: number, floor: FloorHeight, controls: Controls = NO_CONTROLS) {
  const heights: number[] = [];
  for (let t = 0; t < seconds; t += 1 / 60) {
    stepWhale(whale, controls, 1 / 60, floor);
    level(whale);
    heights.push(whale.position.y);
  }
  return heights;
}

const aimed = (y: number, pitch: number, speed = 14) => {
  const whale = createWhale(y);
  whale.pitch = whale.targetPitch = pitch;
  whale.speed = speed;
  return whale;
};

describe('diving', () => {
  it('goes into the sea when heading down over it', () => {
    const whale = aimed(60, -0.6);
    swim(whale, 12, sea);
    expect(whale.position.y).toBeLessThan(-20);
  });

  it('still floats up over land', () => {
    const whale = aimed(90, -0.6);
    expect(Math.min(...swim(whale, 20, land))).toBeGreaterThan(34);
  });

  it('goes slower and turns more slowly in water than in the air', () => {
    const run = (y: number) => {
      const whale = createWhale(y);
      swim(whale, 3, sea, { turn: 1, climb: 0, throttle: 0 });
      return { distance: Math.hypot(whale.position.x, whale.position.z), turned: whale.yaw };
    };
    const air = run(100);
    const water = run(-100);
    expect(water.distance).toBeLessThan(air.distance * 0.8);
    expect(water.turned).toBeLessThan(air.turned * 0.8);
  });

  it('follows the sea bed without touching it', () => {
    const bed: FloorHeight = () => -40;
    const whale = aimed(-10, -1);
    const heights = swim(whale, 20, bed, { turn: 0, climb: -1, throttle: 0 });
    expect(Math.min(...heights)).toBeGreaterThan(-37);
    expect(whale.position.y).toBeLessThan(-25);
  });

  it.each([-1, -3, -8, -14])('does not judder in water %d m deep', (depth) => {
    const whale = aimed(20, -0.7);
    const heights = swim(whale, 30, () => depth, { turn: 0, climb: -1, throttle: 0 }).slice(1200);
    const steps = heights.slice(1).map((y, i) => y - heights[i]);
    expect(Math.max(...steps.map((step) => Math.abs(step)))).toBeLessThan(0.02);
  });
});

describe('diving near the shore', () => {
  /** x = 200 から先は高さ 60 m の陸 */
  const coast: FloorHeight = (x) => (x < 200 ? -60 : 60);

  it('goes under when heading down towards land', () => {
    const whale = aimed(20, -0.8);
    expect(Math.min(...swim(whale, 8, coast))).toBeLessThan(-8);
  });

  it('still gets over the land ahead', () => {
    const whale = aimed(20, -0.8);
    for (let t = 0; t < 60; t += 1 / 60) {
      stepWhale(whale, NO_CONTROLS, 1 / 60, coast);
      expect(whale.position.y).toBeGreaterThan(coast(whale.position.x, whale.position.z));
    }
  });

  it('lets a small whale under the water where it is only 6 m deep', () => {
    const whale = aimed(10, -0.7);
    whale.bodyLength = 4.6;
    swim(whale, 20, () => -6, { turn: 0, climb: -1, throttle: 0 });
    expect(whale.position.y).toBeLessThan(-2.5);
  });
});

describe('breaching', () => {
  const jump = (whale: WhaleState, controls: Controls = NO_CONTROLS) => {
    const heights = swim(whale, 8, sea, controls);
    return { top: Math.max(...heights), end: whale.position.y };
  };

  it('leaps out of the water in an arc and falls back when surfacing fast', () => {
    const { top, end } = jump(aimed(-30, 0.8, 24));
    expect(top).toBeGreaterThan(8);
    expect(top).toBeLessThan(45);
    expect(end).toBeLessThan(0);
  });

  it('just swims out into the sky when surfacing slowly', () => {
    const whale = aimed(-8, 0.25, 8);
    swim(whale, 20, sea);
    expect(whale.leap).toBeNull();
    expect(whale.position.y).toBeGreaterThan(5);
  });

  it('keeps flying after a leap while the climb key is held', () => {
    const whale = aimed(-30, 0.8, 24);
    expect(jump(whale, { turn: 0, climb: 1, throttle: 0 }).end).toBeGreaterThan(10);
    expect(whale.leap).toBeNull();
  });

  it('completes the leap over shallow water', () => {
    const whale = aimed(-6, 0.9, 26);
    let airborne = 0;
    for (let t = 0; t < 8; t += 1 / 60) {
      stepWhale(whale, NO_CONTROLS, 1 / 60, () => -8);
      level(whale);
      if (whale.leap) airborne += 1 / 60;
    }
    expect(airborne).toBeGreaterThan(1);
  });

  it('comes down without spinning back', () => {
    const whale = aimed(-30, 0.8, 24);
    let fastest = 0;
    let previous = whale.roll;
    for (let t = 0; t < 10; t += 1 / 60) {
      stepWhale(whale, NO_CONTROLS, 1 / 60, sea);
      level(whale);
      fastest = Math.max(fastest, Math.abs(whale.roll - previous) * 60);
      previous = whale.roll;
    }
    expect(fastest).toBeLessThan(2.5);
    expect(Math.abs(whale.roll)).toBeLessThan(0.1);
  });

  it.each(
    [0.3, 0.7, 1].flatMap((pitch) => [
      [pitch, 0, 1],
      [pitch, 1, 0],
      [pitch, 1, 1],
    ]),
  )('does not snap the body when leaping and ending the leap at a pitch of %d, climb %d, throttle %d', (pitch, climb, throttle) => {
    const whale = aimed(-60, pitch);
    // 作ったばかりのクジラは上下の速さが 0 なので、1 ステップ泳がせてから比べる
    stepWhale(whale, NO_CONTROLS, 1 / 60, sea);
    let previous = bodyPitch(whale);
    let largest = 0;
    let leapt = false;
    for (let t = 0; t < 25 && !(leapt && !whale.leap); t += 1 / 60) {
      stepWhale(whale, { turn: 0, climb, throttle }, 1 / 60, sea);
      leapt ||= whale.leap !== null;
      const next = bodyPitch(whale);
      largest = Math.max(largest, Math.abs(next - previous));
      previous = next;
    }
    expect(leapt && !whale.leap).toBe(true);
    expect(largest).toBeLessThan(0.06);
  });

  it('swims out of a leap along the arc, not along the lagging body', () => {
    const whale = aimed(-30, 0.7, 24);
    const climb = { turn: 0, climb: 1, throttle: 0 };
    while (!whale.leap) stepWhale(whale, climb, 1 / 60, sea);
    level(whale);
    let arc = 0;
    while (whale.leap) {
      arc = Math.atan2(whale.leap.y, Math.hypot(whale.leap.x, whale.leap.z));
      stepWhale(whale, climb, 1 / 60, sea);
    }
    expect(whale.targetPitch).toBeCloseTo(Math.max(0, arc), 2);
  });

  it('keeps the heading steered during the leap', () => {
    const whale = aimed(-30, 0.8, 24);
    while (!whale.leap) stepWhale(whale, NO_CONTROLS, 1 / 60, sea);
    whale.targetYaw += 0.8;
    swim(whale, 8, sea);
    expect(whale.yaw).toBeGreaterThan(0.5);
  });

  it('does not leap into a cliff right ahead', () => {
    const takeoff = aimed(-30, 0.8, 24);
    while (!takeoff.leap) stepWhale(takeoff, NO_CONTROLS, 1 / 60, sea);
    for (let gap = 0; gap <= 60; gap += 5) {
      const edge = takeoff.position.x + gap;
      const cliff = (x: number) => (x > edge ? 60 : -40);
      const whale = aimed(-30, 0.8, 24);
      let deepest = 0;
      for (let t = 0; t < 8; t += 1 / 60) {
        stepWhale(whale, NO_CONTROLS, 1 / 60, cliff);
        level(whale);
        deepest = Math.max(deepest, cliff(whale.position.x) - whale.position.y);
      }
      expect(deepest, `cliff ${gap}m ahead`).toBeLessThanOrEqual(0);
    }
  });

  it.each([
    ['a low beach', 3, NO_CONTROLS, 14],
    ['a low beach with a long body', 1, NO_CONTROLS, 26],
    ['a shore while climbing', 3, { turn: 0, climb: 1, throttle: 0 }, 14],
  ] as const)('still leaps towards %s', (_, height, controls, length) => {
    const jumper = () => Object.assign(aimed(-30, 0.8, 24), { bodyLength: length });
    const takeoff = jumper();
    while (!takeoff.leap) stepWhale(takeoff, controls, 1 / 60, sea);
    for (const gap of [15, 30, 60]) {
      const edge = takeoff.position.x + gap;
      const whale = jumper();
      let leapt = false;
      for (let t = 0; t < 8; t += 1 / 60) {
        stepWhale(whale, controls, 1 / 60, (x) => (x > edge ? height : -40));
        level(whale);
        leapt ||= whale.leap !== null;
      }
      expect(leapt, `${height}m land ${gap}m ahead`).toBe(true);
    }
  });

  it('jumps higher with a longer body', () => {
    const top = (length: number) => {
      const whale = aimed(-30, 0.8, 24);
      whale.bodyLength = length;
      return jump(whale).top;
    };
    expect(top(25)).toBeGreaterThan(top(5));
  });
});

describe('immersion', () => {
  it('goes from the air to the water over a few meters', () => {
    expect(immersion(3)).toBe(0);
    expect(immersion(-6)).toBe(1);
    expect(immersion(-1)).toBeGreaterThan(0);
  });
});

describe('cameraFloorAt', () => {
  it('keeps the camera over the surface while the whale is in the air', () => {
    expect(cameraFloorAt(-100, 20)).toBeCloseTo(0);
  });

  it('lets the camera down to the sea bed with a diving whale', () => {
    expect(cameraFloorAt(-100, -30)).toBeLessThan(-100 + 1);
  });

  it('keeps the camera over land either way', () => {
    expect(cameraFloorAt(50, -30)).toBe(50);
  });
});

describe('cameraHeight', () => {
  it('pulls the camera under the surface after a whale which is under the water', () => {
    expect(cameraHeight(5, -12)).toBeLessThan(-1);
  });

  it('leaves the camera alone while the whale is in the air', () => {
    expect(cameraHeight(5, 3)).toBe(5);
    expect(cameraHeight(-20, -30)).toBe(-20);
  });

  it('moves little by little as the whale goes down', () => {
    for (let y = 0; y > -10; y -= 0.1) expect(Math.abs(cameraHeight(5, y - 0.1) - cameraHeight(5, y))).toBeLessThan(0.3);
  });
});

describe('cameraFloorAt at the shore', () => {
  it('does not jump between the land and the sea', () => {
    expect(Math.abs(cameraFloorAt(0.01, -12) - cameraFloorAt(-0.01, -12))).toBeLessThan(0.1);
  });
});
