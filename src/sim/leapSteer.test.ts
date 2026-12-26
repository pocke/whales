import { describe, expect, it } from 'vitest';
import { SPECIES, SPECIES_IDS } from '../whale/species';
import { createTerrain } from './terrain';
import { bodyPitch, createWhale, NO_CONTROLS, stepWhale, type Controls, type FloorHeight, type WhaleState } from './flight';

const sea: FloorHeight = () => -500;
const DT = 1 / 60;

/** 深い所から aim の向きで泳ぎ上がり、跳ねた直後の状態 */
function takeoff(aim: number, controls: Partial<Controls> = {}, length = 14, floor = sea) {
  const whale = createWhale(-60);
  whale.bodyLength = length;
  whale.pitch = whale.targetPitch = aim;
  for (let i = 0; i < 2000 && !whale.leap; i++) stepWhale(whale, { ...NO_CONTROLS, ...controls }, DT, floor);
  expect(whale.leap).not.toBeNull();
  return whale;
}

function fly(whale: WhaleState, seconds: number, controls: Partial<Controls> = {}, onStep = () => {}, floor = sea) {
  for (let i = 0; i < seconds / DT; i++) {
    stepWhale(whale, { ...NO_CONTROLS, ...controls }, DT, floor);
    onStep();
  }
}

const PACES = [{}, { throttle: 1 }, { dash: 1 }];
const BODIES = SPECIES_IDS.flatMap((id) => PACES.map((pace) => [id, pace] as const));

/** 1 コマで変わる傾き、上下の速さ、向きの最大 */
function jolts(whale: WhaleState) {
  const worst = { pitch: 0, vertical: 0, yaw: 0 };
  let before = { pitch: bodyPitch(whale), vertical: whale.verticalSpeed, yaw: whale.yaw };
  return {
    worst,
    watch() {
      const now = { pitch: bodyPitch(whale), vertical: whale.verticalSpeed, yaw: whale.yaw };
      for (const key of ['pitch', 'vertical', 'yaw'] as const) worst[key] = Math.max(worst[key], Math.abs(now[key] - before[key]));
      before = now;
    },
  };
}

/** 速く泳ぐほど、頭を起こすだけで上下の速さは大きく変わる */
const smooth = ({ worst }: ReturnType<typeof jolts>, speed: number) => {
  expect(worst.pitch).toBeLessThan(0.07);
  expect(worst.vertical).toBeLessThan(Math.max(1.5, speed * 0.035));
  expect(worst.yaw).toBeLessThan(0.02);
};

function staysOut(aim: number, pace: Partial<Controls>, length: number) {
  const whale = takeoff(aim, pace, length);
  fly(whale, DT, pace);
  const seen = jolts(whale);
  let lowest = Infinity;
  whale.idleTime = 0;
  fly(whale, 8, pace, () => {
    seen.watch();
    lowest = Math.min(lowest, whale.position.y);
  });
  expect(lowest).toBeGreaterThan(0);
  expect(whale.targetPitch).toBeCloseTo(aim, 5);
  smooth(seen, whale.speed);
}

describe('leaping while aiming up', () => {
  it.each(BODIES)('flies on into the sky (%s, %o)', (id, pace) => {
    const whale = takeoff(0.8, pace, SPECIES[id].length);
    // 弧に入るコマは、泳ぎの上下の速さから弧のものへ切り替わる
    fly(whale, DT, pace);
    const seen = jolts(whale);
    let lowest = Infinity;
    // 10 秒操作が無いと向きは水平へ戻る
    whale.idleTime = 0;
    fly(whale, 8, pace, () => {
      seen.watch();
      lowest = Math.min(lowest, whale.position.y);
    });
    expect(whale.leap).toBeNull();
    expect(lowest).toBeGreaterThan(0);
    expect(whale.targetPitch).toBeCloseTo(0.8, 5);
    smooth(seen, whale.speed);
  });

  it('flies on when the aim is brought down only as far as 0.25', () => {
    const whale = takeoff(0.8);
    whale.targetPitch = 0.25;
    whale.idleTime = 0;
    fly(whale, 8);
    expect(whale.position.y).toBeGreaterThan(0);
  });

  it.each([0.21, 0.25, 0.3, 0.35])('never returns to the sea when the aim which took off (%d) is held in a dash', (aim) => {
    for (const id of SPECIES_IDS) staysOut(aim, { dash: 1 }, SPECIES[id].length);
  });

  it('never returns to the sea when a shallow aim is held with only the throttle', () => {
    staysOut(0.32, { throttle: 1 }, SPECIES.blue.length);
  });

  it.each(BODIES)('flies on without a jolt with only the climb key (%s, %o)', (id, pace) => {
    const controls = { ...pace, climb: 1 };
    const whale = takeoff(0.8, controls, SPECIES[id].length);
    whale.targetPitch = 0;
    fly(whale, DT, controls);
    const seen = jolts(whale);
    fly(whale, 8, controls, () => seen.watch());
    expect(whale.leap).toBeNull();
    smooth(seen, whale.speed);
  });

  it.each([0, 0.1, 0.19, -0.5])('still falls back into the sea when the aim is brought to %d', (aim) => {
    const whale = takeoff(0.8);
    whale.targetPitch = aim;
    let lowest = Infinity;
    fly(whale, 8, {}, () => (lowest = Math.min(lowest, whale.position.y)));
    expect(lowest).toBeLessThan(0);
  });

  it.each(BODIES)('turns back up out of the fall without a jolt (%s, %o)', (id, pace) => {
    const whale = takeoff(0.8, pace, SPECIES[id].length);
    whale.targetPitch = 0;
    for (let i = 0; i < 2000 && whale.leap!.y > -0.6 * whale.leap!.launch; i++) stepWhale(whale, { ...NO_CONTROLS, ...pace }, DT, sea);
    expect(whale.leap).not.toBeNull();
    const seen = jolts(whale);
    whale.targetPitch = 0.8;
    whale.idleTime = 0;
    fly(whale, 8, pace, () => seen.watch());
    expect(whale.leap).toBeNull();
    expect(whale.position.y).toBeGreaterThan(0);
    smooth(seen, whale.speed);
  });
});

describe('steering in a leap', () => {
  const speed = (whale: WhaleState) => Math.hypot(whale.leap!.x, whale.leap!.z);

  it.each([1, -1])('turns with the keys (%d), keeping the speed over the water', (turn) => {
    const whale = takeoff(0.8);
    whale.targetPitch = 0;
    const before = speed(whale);
    const { x, z } = whale.position;
    fly(whale, 1.5, { turn });
    expect(whale.leap).not.toBeNull();
    expect(whale.yaw * turn).toBeGreaterThan(0.3);
    expect((whale.position.z - z) * turn).toBeGreaterThan(1);
    expect(whale.position.x).toBeGreaterThan(x);
    expect(speed(whale)).toBeCloseTo(before, 6);
    expect(Math.atan2(whale.leap!.z, whale.leap!.x)).toBeCloseTo(whale.yaw, 6);
    expect(whale.yawRate * turn).toBeGreaterThan(0);
  });

  it('turns toward where the view is aimed', () => {
    const whale = takeoff(0.8);
    whale.targetPitch = 0;
    whale.targetYaw += 0.8;
    fly(whale, 1.5);
    expect(whale.yaw).toBeGreaterThan(0.5);
  });

  it('does not turn into a cliff beside the arc', () => {
    for (const gap of [10, 20, 40, 80, 120]) {
      const start = takeoff(0.8, { dash: 1 });
      const edge = start.position.z + gap;
      const cliff: FloorHeight = (_, z) => (z > edge ? 200 : -500);
      const whale = takeoff(0.8, { dash: 1 }, 14, cliff);
      whale.targetPitch = 0;
      let inside = false;
      for (let i = 0; i < 600 && whale.leap; i++) {
        stepWhale(whale, { ...NO_CONTROLS, turn: 1 }, DT, cliff);
        inside ||= whale.position.y < cliff(whale.position.x, whale.position.z);
      }
      expect(inside, `cliff ${gap}m beside`).toBe(false);
    }
  });
});

describe('land which the arc was not checked against', () => {
  /** 跳ぶまで before、跳んでからは after の操作で、aim へ向け直して着くまで追う */
  function deepest(floor: FloorHeight, before: Partial<Controls>, after: Partial<Controls>, aim: number) {
    const whale = createWhale(-60);
    whale.pitch = whale.targetPitch = 0.8;
    let leapt = false;
    let depth = -Infinity;
    let jolt = 0;
    for (let i = 0; i < 900; i++) {
      // 弧の上下の速さ。verticalSpeed は弧に入ったコマではまだ泳ぎの値
      const vertical = whale.leap?.y ?? whale.verticalSpeed;
      const flying = whale.leap !== null;
      stepWhale(whale, { ...NO_CONTROLS, ...(leapt ? after : before) }, DT, floor);
      if (whale.leap && !leapt) {
        leapt = true;
        whale.targetPitch = aim;
        whale.idleTime = 0;
      }
      // 海の上の空中で泳ぎに渡すコマ。着水と、地面に近づいて浮き上がるコマは数えない
      if (flying && !whale.leap && whale.position.y > 0 && floor(whale.position.x, whale.position.z) < 0) jolt = Math.max(jolt, Math.abs(whale.verticalSpeed - vertical));
      depth = Math.max(depth, floor(whale.position.x, whale.position.z) - whale.position.y);
    }
    return { depth, jolt };
  }

  /** 弧に入る位置 */
  const origin = (before: Partial<Controls>) => takeoff(0.8, before).position;

  it.each([{}, { dash: 1 }])('does not fly into a wall ahead when the aim is levelled while rising (%o)', (pace) => {
    const { x } = origin(pace);
    for (let gap = 20; gap <= 300; gap += 10) {
      const wall: FloorHeight = (at) => (at > x + gap ? 40 : -500);
      const { depth, jolt } = deepest(wall, pace, pace, 0);
      expect(depth, `wall ${gap}m ahead`).toBeLessThan(0);
      expect(jolt, `wall ${gap}m ahead`).toBeLessThan(2);
    }
  });

  it.each([{}, { dash: 1 }])('does not rise into a mountain ahead when the aim is levelled (%o)', (pace) => {
    const { x } = origin(pace);
    for (let gap = 40; gap <= 300; gap += 10) {
      const mountain: FloorHeight = (at) => (at > x + gap ? 200 : -500);
      expect(deepest(mountain, pace, pace, 0).depth, `mountain ${gap}m ahead`).toBeLessThan(0);
    }
  });

  it('turns back into swimming in mid-air without a jolt when the arc would reach a far mountain', () => {
    const { x } = origin({ dash: 1 });
    // 遠いので地面の回避はまだ働かず、泳ぎへの切り替わりだけが残る
    const mountain: FloorHeight = (at) => (at > x + 350 ? 200 : -500);
    const { jolt } = deepest(mountain, { dash: 1 }, { dash: 1 }, 0);
    expect(jolt).toBeGreaterThan(0);
    expect(jolt).toBeLessThan(2);
  });

  it.each([{}, { dash: 1 }])('does not fly into a cliff when the turn is let go of after the takeoff (%o)', (pace) => {
    const before = { ...pace, turn: 1 };
    const { x, z } = origin(before);
    for (let gap = 10; gap <= 200; gap += 10) {
      for (const side of [2, 10, 30]) {
        const corner: FloorHeight = (atX, atZ) => (atX > x + gap && atZ < z + side ? 200 : -500);
        expect(deepest(corner, before, pace, 0).depth, `${gap}m ahead, ${side}m beside`).toBeLessThan(0);
      }
    }
  });
});

describe('handing an arc back to swimming low over high land', () => {
  const plateau: FloorHeight = () => 60;

  it.each([0.5, 1.5, 2.5])('keeps the %f m/s it was rising at, though the ground lifts the whale', (rising) => {
    const whale = createWhale(74);
    whale.speed = 24;
    whale.leap = { x: 24, y: rising, z: 0, launch: 40 };
    stepWhale(whale, { ...NO_CONTROLS, climb: 1 }, DT, plateau);

    expect(whale.leap).toBeNull();
    expect(Math.abs(whale.verticalSpeed - rising)).toBeLessThan(1);
    const seen = jolts(whale);
    fly(whale, 2, { climb: 1 }, seen.watch, plateau);
    expect(seen.worst.vertical).toBeLessThan(1.5);
  });
});

describe('coming down onto land with the sink key', () => {
  it.each<[string, FloorHeight]>([
    ['flat land', () => 40],
    ['a slope', (x) => 20 + x * 0.3],
    ['shallows', () => -3],
  ])('brakes before it gets there instead of stopping at once, over %s', (_, floor) => {
    const whale = createWhale(floor(0, 0) + 60);
    whale.speed = 30;
    whale.pitch = -0.8;
    whale.leap = { x: 24, y: -32, z: 0, launch: 40 };
    whale.verticalSpeed = whale.leap.y;
    const seen = jolts(whale);
    let lowest = Infinity;
    fly(
      whale,
      4,
      { climb: -1 },
      () => {
        seen.watch();
        lowest = Math.min(lowest, whale.position.y - floor(whale.position.x, whale.position.z));
      },
      floor,
    );

    expect(whale.leap).toBeNull();
    expect(seen.worst.vertical).toBeLessThan(2.5);
    expect(seen.worst.pitch).toBeLessThan(0.07);
    expect(lowest).toBeGreaterThan(3);
  });
});

describe('arcs beside real coasts', () => {
  const terrain = createTerrain(1);
  const floor: FloorHeight = (x, z) => terrain.height(x, z);

  /** 今の向きへまっすぐ跳び続けると、泳ぎに戻るより先に、頭か胴が陸に 2 m より深く入るか */
  function reallyHits({ position, bodyLength }: WhaleState, leap: NonNullable<WhaleState['leap']>) {
    const forward = Math.hypot(leap.x, leap.z);
    for (let t = 0; ; t += 1 / 240) {
      const height = position.y + leap.y * t - 6 * t * t;
      if (height < 0) return false;
      for (const ahead of [0, bodyLength / 2]) {
        const at = t + ahead / forward;
        const ground = floor(position.x + leap.x * at, position.z + leap.z * at);
        if (ground > 0 && ground > height + 2) return true;
      }
      if (leap.y - 12 * t < 0 && height < floor(position.x + leap.x * t, position.z + leap.z * t) + 12) return false;
    }
  }

  it('does not sink into the land when braking at 10 fps', () => {
    const whale = createWhale(-30);
    Object.assign(whale.position, { x: -14831.9, z: 29551.87 });
    whale.yaw = whale.targetYaw = 2.9663;
    whale.pitch = whale.targetPitch = 0.85;
    whale.speed = 60;
    for (let i = 0; i < 100 && !whale.leap; i++) stepWhale(whale, { ...NO_CONTROLS, dash: 1 }, 0.1, floor);
    expect(whale.leap).not.toBeNull();
    whale.targetPitch = 0;
    let depth = -Infinity;
    for (let i = 0; i < 200; i++) {
      whale.idleTime = 0;
      stepWhale(whale, { ...NO_CONTROLS, dash: 1, climb: i < 10 ? 0 : -1 }, 0.1, floor);
      depth = Math.max(depth, floor(whale.position.x, whale.position.z) - whale.position.y);
    }
    expect(depth).toBeLessThan(2);
  });

  it('ends an arc in mid-air only when going on would reach land', () => {
    let state = 5;
    const random = () => (state = (state * 48271) % 2147483647) / 2147483647;
    let leaps = 0;
    let needless = 0;
    while (leaps < 120) {
      const x = (random() - 0.5) * 60000;
      const z = (random() - 0.5) * 60000;
      const yaw = random() * 6.28;
      if (floor(x, z) > -40) continue;
      if (![60, 120, 180, 240].some((d) => floor(x + Math.cos(yaw) * d, z + Math.sin(yaw) * d) > 15)) continue;
      const whale = createWhale(-30);
      Object.assign(whale.position, { x, z });
      whale.yaw = whale.targetYaw = yaw;
      whale.pitch = whale.targetPitch = 0.85;
      whale.speed = 60;
      for (let i = 0; i < 600 && !whale.leap; i++) stepWhale(whale, { ...NO_CONTROLS, dash: 1 }, DT, floor);
      if (!whale.leap) continue;
      leaps++;
      whale.targetPitch = 0;
      whale.idleTime = 0;
      for (let i = 0; i < 900 && whale.leap; i++) {
        const before = { ...whale, position: { ...whale.position } };
        const leap = { ...whale.leap };
        stepWhale(whale, { ...NO_CONTROLS, dash: 1, turn: 1 }, DT, floor);
        const clear = before.position.y > Math.max(0, floor(before.position.x, before.position.z)) + 20;
        if (!whale.leap && clear && !reallyHits(before, leap)) needless++;
      }
    }
    expect(needless).toBe(0);
  });
});

describe('a turn which would reach land', () => {
  it('is not taken, and the arc goes on into the water', () => {
    const { z } = takeoff(0.8, { dash: 1 }).position;
    const cliff: FloorHeight = (_, at) => (at > z + 20 ? 200 : -500);
    const whale = takeoff(0.8, { dash: 1 }, 14, cliff);
    whale.targetPitch = 0;
    let bend = 0;
    let rate = whale.yawRate;
    let lowest = Infinity;
    for (let i = 0; i < 900 && whale.leap; i++) {
      lowest = Math.min(lowest, whale.position.y);
      stepWhale(whale, { ...NO_CONTROLS, turn: 1 }, DT, cliff);
      bend = Math.max(bend, Math.abs(whale.yawRate - rate));
      rate = whale.yawRate;
    }
    expect(lowest).toBeLessThan(0);
    // 胴の曲がりは yawRate をそのまま使う
    expect(bend).toBeLessThan(0.1);
  });
});

describe('aiming up while holding the sink key', () => {
  it('falls back into the sea', () => {
    const whale = takeoff(0.8);
    let lowest = Infinity;
    fly(whale, 8, { climb: -1 }, () => (lowest = Math.min(lowest, whale.position.y)));
    expect(lowest).toBeLessThan(0);
  });
});
