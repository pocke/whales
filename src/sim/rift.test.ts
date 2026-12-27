import { describe, expect, it } from 'vitest';
import { cameraScaleFor, createCamera, stepCamera, type CameraState } from './camera';
import { bodyPitch, CRUISE_SPEED, DASH_SPEED, MAX_DT, MIN_SPEED, NO_CONTROLS, type Controls, type FloorHeight } from './flight';
import {
  cancelRift,
  createRift,
  driveWhale,
  holdsControls,
  isDrawn,
  OPEN_SECONDS,
  requestStyle,
  riftDistance,
  riftOpenness,
  stepRift,
  type Rift,
  type RiftEvent,
  type RiftInput,
  waitRift,
} from './rift';
import { riftCracks, riftOutline } from './riftShape';
import { SPECIES, SPECIES_IDS, type SpeciesId } from '../whale/species';
import { createTerrain, SEA_LEVEL } from './terrain';
import { createWorld, stepWorld, type World } from './world';

const LENGTH = 14;
const sea: FloorHeight = () => 0;

interface Sim {
  rift: Rift;
  world: World;
  camera: CameraState;
  length: number;
  floor: FloorHeight;
  events: RiftEvent[];
  dashHeld?: number;
}

function createSim(floor: FloorHeight = sea, altitude = 120): Sim {
  const world = createWorld();
  world.whale.position.y = altitude;
  return { rift: createRift('pictureBook'), world, camera: createCamera(world.whale), length: LENGTH, floor, events: [] };
}

function inputOf({ world, camera, length, floor }: Sim, ready = true): RiftInput {
  const { whale, origin } = world;
  const absolute = (p: { x: number; y: number; z: number }) => ({ x: p.x + origin.x, y: p.y, z: p.z + origin.z });
  return {
    whale: { ...whale, position: absolute(whale.position) },
    camera: { ...camera, position: absolute(camera.position), target: absolute(camera.target) },
    length,
    ready,
    floor,
  };
}

function step(sim: Sim, dt = 1 / 60, ready = true): RiftEvent[] {
  const { rift, world, camera, floor } = sim;
  const controls = driveWhale(rift, world.whale, world.origin, sim.dashHeld ?? 0) ?? NO_CONTROLS;
  const origin = { ...world.origin };
  stepWorld(world, controls, dt, floor);
  camera.position.x -= world.origin.x - origin.x;
  camera.position.z -= world.origin.z - origin.z;
  const relative = (x: number, z: number) => floor(x + world.origin.x, z + world.origin.z);
  stepCamera(camera, world.whale, { freeLook: false, title: false }, dt, relative);
  const events = stepRift(rift, inputOf(sim, ready), dt);
  sim.events.push(...events);
  return events;
}

function runUntil(sim: Sim, done: () => boolean, dt = 1 / 60, seconds = 20) {
  for (let t = 0; t < seconds; t += dt) {
    if (done()) return t;
    step(sim, dt);
  }
  throw new Error(`not done in ${seconds}s: ${sim.rift.phase}`);
}

const idle = (sim: Sim) => () => sim.rift.phase === 'idle';

describe('requestStyle', () => {
  it('ignores the current style', () => {
    const rift = createRift('watercolor');
    requestStyle(rift, 'watercolor');
    expect(rift).toMatchObject({ phase: 'idle', next: null });
  });

  it('starts preparing the requested style', () => {
    const rift = createRift('pictureBook');
    requestStyle(rift, 'realistic');
    expect(rift).toMatchObject({ phase: 'preparing', style: 'pictureBook', next: 'realistic' });
  });

  it('switches to the last requested style after the current switch ends', () => {
    const sim = createSim();
    requestStyle(sim.rift, 'realistic');
    step(sim);
    requestStyle(sim.rift, 'lowPoly');
    requestStyle(sim.rift, 'watercolor');
    expect(sim.rift.next).toBe('realistic');
    runUntil(sim, () => sim.events.includes('close'));
    expect(sim.rift).toMatchObject({ style: 'realistic', phase: 'preparing', next: 'watercolor' });
    runUntil(sim, idle(sim));
    expect(sim.rift.style).toBe('watercolor');
    expect(sim.events.filter((e) => e === 'switch')).toHaveLength(2);
  });

  it('does nothing more when the last press returns to the style being switched to', () => {
    const sim = createSim();
    requestStyle(sim.rift, 'realistic');
    step(sim);
    requestStyle(sim.rift, 'lowPoly');
    requestStyle(sim.rift, 'realistic');
    runUntil(sim, idle(sim));
    expect(sim.events.filter((e) => e === 'switch')).toHaveLength(1);
    expect(sim.rift.style).toBe('realistic');
  });

  it('can go back to the previous style while switching', () => {
    const sim = createSim();
    requestStyle(sim.rift, 'realistic');
    step(sim);
    requestStyle(sim.rift, 'pictureBook');
    runUntil(sim, () => sim.events.filter((e) => e === 'switch').length === 2);
    expect(sim.rift.style).toBe('pictureBook');
  });
});

describe('stepRift', () => {
  it('does not open the rift before the next style is ready', () => {
    const sim = createSim();
    requestStyle(sim.rift, 'lowPoly');
    for (let i = 0; i < 120; i++) step(sim, 1 / 60, false);
    expect(sim.rift).toMatchObject({ phase: 'preparing', pose: null });
    expect(step(sim)).toEqual(['open']);
    expect(sim.rift.phase).toBe('opening');
  });

  it('opens ahead of the whale, far enough to build up speed, facing along its course', () => {
    const sim = createSim();
    sim.world.whale.yaw = sim.world.whale.targetYaw = Math.PI / 2;
    requestStyle(sim.rift, 'lowPoly');
    step(sim);
    const pose = sim.rift.pose!;
    const { x, z } = sim.world.whale.position;
    expect(pose.yaw).toBeCloseTo(Math.PI / 2);
    expect(pose.x).toBeCloseTo(x, 0);
    expect(pose.z - z).toBeGreaterThan(LENGTH / 2 + 30);
    expect(pose.z - z).toBeLessThan(LENGTH / 2 + 70);
  });

  it('goes through open, enter, switch and close in that order within a few seconds', () => {
    const sim = createSim();
    requestStyle(sim.rift, 'lowPoly');
    const seconds = runUntil(sim, idle(sim));
    expect(sim.events).toEqual(['open', 'enter', 'switch', 'close']);
    expect(seconds).toBeGreaterThan(1.2);
    expect(seconds).toBeLessThan(6);
  });

  it('switches the world only when the camera reaches the rift', () => {
    const sim = createSim();
    requestStyle(sim.rift, 'lowPoly');
    runUntil(sim, () => sim.events.includes('switch'));
    const distance = riftDistance(sim.rift.pose!, inputOf(sim).camera.position);
    expect(distance).toBeGreaterThan(-6);
    expect(distance).toBeLessThan(1);
  });

  it('leads the camera and the whale through the inside of the opening', () => {
    for (const [altitude, cameraDistance] of [
      [120, 30],
      [13, 30],
      [800, 90],
      [120, 16],
    ]) {
      const sim = createSim(sea, altitude);
      sim.camera.targetDistance = sim.camera.distance = cameraDistance;
      requestStyle(sim.rift, 'lowPoly');
      const inside = (p: { x: number; y: number; z: number }) => {
        const pose = sim.rift.pose!;
        const across = -(p.x - pose.x) * Math.sin(pose.yaw) + (p.z - pose.z) * Math.cos(pose.yaw);
        return Math.hypot(across / pose.halfWidth, (p.y - pose.y) / pose.halfHeight);
      };
      runUntil(sim, () => sim.events.includes('enter'));
      expect(inside(inputOf(sim).whale.position)).toBeLessThan(0.6);
      runUntil(sim, () => sim.events.includes('switch'));
      expect(inside(inputOf(sim).camera.position)).toBeLessThan(0.65);
    }
  });

  it('keeps the opening above the ground and the sea', () => {
    const hill: FloorHeight = (x) => (x > 30 ? 180 : 0);
    for (const floor of [sea, hill]) {
      const sim = createSim(floor, 13);
      requestStyle(sim.rift, 'lowPoly');
      step(sim);
      const pose = sim.rift.pose!;
      expect(pose.y - pose.halfHeight).toBeGreaterThan(floor(pose.x, pose.z));
      runUntil(sim, idle(sim));
      expect(sim.rift.style).toBe('lowPoly');
    }
  });

  it('keeps its place across a rebase of the origin', () => {
    const near = createSim();
    near.world.whale.position.x = 1000;
    near.camera = createCamera(near.world.whale);
    requestStyle(near.rift, 'lowPoly');
    step(near);
    const { x, z } = near.rift.pose!;
    runUntil(near, () => near.world.origin.x > 0);
    expect(near.rift.pose).toMatchObject({ x, z });
    const seconds = runUntil(near, idle(near));
    expect(seconds).toBeLessThan(6);
  });

  it('finishes even with large time steps', () => {
    const sim = createSim();
    requestStyle(sim.rift, 'lowPoly');
    runUntil(sim, idle(sim), 0.1);
    expect(sim.rift.style).toBe('lowPoly');
  });

  it('switches anyway when the camera never reaches the rift', () => {
    const sim = createSim();
    requestStyle(sim.rift, 'lowPoly');
    const stuck = inputOf(sim);
    const events: RiftEvent[] = [];
    for (let t = 0; t < 15; t += 0.1) events.push(...stepRift(sim.rift, stuck, 0.1));
    expect(events).toEqual(['open', 'switch', 'close']);
  });
});

describe('driveWhale', () => {
  it('leaves the controls to the player while idle and while preparing', () => {
    const sim = createSim();
    const before = { ...sim.world.whale };
    expect(driveWhale(sim.rift, sim.world.whale, sim.world.origin, 0)).toBeNull();
    requestStyle(sim.rift, 'lowPoly');
    expect(driveWhale(sim.rift, sim.world.whale, sim.world.origin, 0)).toBeNull();
    expect(sim.world.whale).toEqual(before);
  });
});

describe('holdsControls', () => {
  it('takes the controls only from when the rift opens until it has closed', () => {
    const sim = createSim();
    requestStyle(sim.rift, 'lowPoly');
    step(sim, 1 / 60, false);
    expect(holdsControls(sim.rift)).toBe(false);
    step(sim);
    expect(holdsControls(sim.rift)).toBe(true);
    runUntil(sim, () => sim.rift.phase === 'closing');
    expect(holdsControls(sim.rift)).toBe(true);
    runUntil(sim, idle(sim));
    expect(holdsControls(sim.rift)).toBe(false);
  });
});

describe('riftOpenness', () => {
  it('grows from 0 to 1 while opening', () => {
    const sim = createSim();
    requestStyle(sim.rift, 'lowPoly');
    expect(riftOpenness(sim.rift)).toBe(0);
    step(sim);
    const early = riftOpenness(sim.rift);
    runUntil(sim, () => sim.rift.phase === 'diving');
    expect(early).toBeLessThan(0.2);
    expect(riftOpenness(sim.rift)).toBe(1);
  });
});

describe('the opening on rough terrain', () => {
  const terrain = createTerrain(1);
  const floor: FloorHeight = (x, z) => Math.max(SEA_LEVEL, terrain.height(x, z));

  /** クジラが面を越えたときと、切り替わったときのカメラが、開口の中心からどれだけ離れていたか。縁が 1 */
  function crossings(x: number, y: number, z: number, yaw: number, speed: number, length: number) {
    const sim = createSim(floor);
    const { whale } = sim.world;
    Object.assign(whale.position, { x, y, z });
    whale.yaw = whale.targetYaw = yaw;
    whale.speed = speed;
    sim.length = length;
    sim.camera = createCamera(whale, cameraScaleFor(length));
    stepCamera(sim.camera, whale, { freeLook: false, title: false }, 0, floor);
    requestStyle(sim.rift, 'lowPoly');
    const inside = (p: { x: number; y: number; z: number }) => {
      const pose = sim.rift.pose!;
      const across = -(p.x - pose.x) * Math.sin(pose.yaw) + (p.z - pose.z) * Math.cos(pose.yaw);
      return Math.hypot(across / pose.halfWidth, (p.y - pose.y) / pose.halfHeight);
    };
    runUntil(sim, () => sim.rift.pose !== null && riftDistance(sim.rift.pose, inputOf(sim).whale.position) >= 0);
    const body = inside(inputOf(sim).whale.position);
    runUntil(sim, () => sim.events.includes('switch'));
    return { body, camera: inside(inputOf(sim).camera.position), pose: sim.rift.pose! };
  }

  it.each([
    [-14510, 501.6, 1890.5, 1.882, 23.8, 5],
    [-9429, 1110.5, 15589.8, 1.687, 7.8, 5],
    [5117.7, 1259.6, 9020.1, 2.167, 23.8, 16],
  ])('lets the whale and the camera through while climbing a slope at %d, %d, %d', (x, y, z, yaw, speed, length) => {
    const { body, camera } = crossings(x, y, z, yaw, speed, length);
    expect(body).toBeLessThan(0.75);
    expect(camera).toBeLessThan(0.75);
  });

  /** 開口の楕円のうち、地面の下にある割合 */
  function sunk(pose: NonNullable<Rift['pose']>) {
    let under = 0;
    let all = 0;
    for (let a = -0.95; a <= 0.96; a += 0.1) {
      for (let b = -0.95; b <= 0.96; b += 0.1) {
        if (a * a + b * b > 1) continue;
        all++;
        const across = a * pose.halfWidth;
        const ground = floor(pose.x - Math.sin(pose.yaw) * across, pose.z + Math.cos(pose.yaw) * across);
        if (pose.y + b * pose.halfHeight < ground) under++;
      }
    }
    return under / all;
  }

  it.each([
    [1650.84, 363.41, 7712.839, -1.8873, 9.99, 15.12],
    [-17730.73, 987.99, 143.11, -3.7469, 13.44, 23.13],
    [-18102.43, 1263.16, 17513.72, -2.8578, 19.42, 8.06],
  ])('does not sink into a steep slope beside it at %d, %d, %d', (x, y, z, yaw, speed, length) => {
    const { body, camera, pose } = crossings(x, y, z, yaw, speed, length);
    expect(sunk(pose)).toBeLessThan(0.05);
    expect(body).toBeLessThan(0.75);
    expect(camera).toBeLessThan(0.75);
  });

  it('lets the whale and the camera through anywhere', () => {
    let state = 7;
    const random = () => (state = (state * 48271) % 2147483647) / 2147483647;
    let worst = 0;
    for (let i = 0; i < 80; i++) {
      const x = (random() - 0.5) * 40000;
      const z = (random() - 0.5) * 40000;
      const y = floor(x, z) + 18 + random() * 150;
      const length = 5 + random() * 20;
      const { body, camera } = crossings(x, y, z, random() * Math.PI * 2, 8 + random() * 20, length);
      worst = Math.max(worst, body, camera);
    }
    expect(worst).toBeLessThan(0.75);
  });
});

describe('changing to another whale while the rift is open', () => {
  it.each([
    ['narwhal', 'blue whale', 4.5, 25],
    ['orca', 'blue whale', 7, 25],
  ])('lets the camera through after a %s becomes a %s', (_, __, before, after) => {
    const sim = createSim(sea, 300);
    sim.length = before;
    sim.camera = createCamera(sim.world.whale, cameraScaleFor(before));
    requestStyle(sim.rift, 'lowPoly');
    step(sim);
    sim.length = after;
    sim.camera.scale = cameraScaleFor(after);
    runUntil(sim, () => sim.events.includes('switch'));
    const pose = sim.rift.pose!;
    expect(Math.abs(sim.camera.position.y - pose.y)).toBeLessThan(0.7 * pose.halfHeight);
    expect(Math.abs(sim.world.whale.position.y - pose.y)).toBeLessThan(0.7 * pose.halfHeight);
  });
});

describe('choosing again while the next style is being prepared', () => {
  const preparing = () => {
    const rift = createRift('pictureBook');
    requestStyle(rift, 'realistic');
    return rift;
  };

  it('changes where the rift will lead', () => {
    const rift = preparing();
    requestStyle(rift, 'watercolor');
    expect(rift).toMatchObject({ style: 'pictureBook', phase: 'preparing', next: 'watercolor', queued: null });
  });

  it('gives up the switch when the current style is chosen', () => {
    const rift = preparing();
    requestStyle(rift, 'pictureBook');
    expect(rift).toMatchObject({ style: 'pictureBook', phase: 'idle', next: null, queued: null });
  });

  it('still queues the choice once the rift has opened', () => {
    const sim = createSim();
    requestStyle(sim.rift, 'realistic');
    step(sim);
    requestStyle(sim.rift, 'pictureBook');
    expect(sim.rift).toMatchObject({ phase: 'opening', next: 'realistic', queued: 'pictureBook' });
  });
});

describe('cancelRift', () => {
  it('drops the switch and takes the next request', () => {
    const rift = createRift('pictureBook');
    requestStyle(rift, 'realistic');
    requestStyle(rift, 'lowPoly');
    cancelRift(rift);
    expect(rift).toMatchObject({ style: 'pictureBook', phase: 'idle', next: null, queued: null });
    requestStyle(rift, 'watercolor');
    expect(rift).toMatchObject({ phase: 'preparing', next: 'watercolor' });
  });
});

describe('the opening over a sea bed', () => {
  const bed: FloorHeight = () => -60;

  it('stays under the water for a whale which is under the water, and lets it through', () => {
    const sim = createSim(bed, -30);
    requestStyle(sim.rift, 'lowPoly');
    runUntil(sim, () => sim.rift.pose !== null);
    expect(sim.rift.pose!.y).toBeLessThan(0);
    runUntil(sim, idle(sim), 1 / 60, 40);
    expect(sim.rift.style).toBe('lowPoly');
  });

  it('keeps its height above the surface, not above the bed, for a whale low over the sea', () => {
    const sim = createSim(bed, 5);
    requestStyle(sim.rift, 'lowPoly');
    runUntil(sim, () => sim.rift.pose !== null);
    expect(sim.rift.pose!.y).toBeGreaterThanOrEqual(18);
  });

  it('takes over a leaping whale', () => {
    const sim = createSim(bed, 8);
    sim.world.whale.leap = { x: 10, y: 8, z: 0, launch: 8 };
    requestStyle(sim.rift, 'lowPoly');
    runUntil(sim, idle(sim), 1 / 60, 40);
    expect(sim.world.whale.leap).toBeNull();
    expect(sim.rift.style).toBe('lowPoly');
  });
});

describe('isDrawn', () => {
  it('keeps the shown style while another one is only being prepared', () => {
    const rift = createRift('lowPoly');
    requestStyle(rift, 'realistic');

    expect(isDrawn(rift, 'lowPoly')).toBe(true);
    expect(isDrawn(rift, 'realistic')).toBe(false);
  });

  it('includes the style seen through an open rift', () => {
    const rift = createRift('realistic');
    requestStyle(rift, 'lowPoly');
    for (const phase of ['opening', 'diving'] as const) {
      rift.phase = phase;
      expect(isDrawn(rift, 'lowPoly')).toBe(true);
      expect(isDrawn(rift, 'realistic')).toBe(true);
    }
  });
});

describe('a rift opened in low flight', () => {
  /** 裂け目の形の一番下。半高を 1 とした値 */
  const bottom = Math.min(
    ...Array.from({ length: 200 }, (_, seed) => {
      const outline = riftOutline(seed);
      return Math.min(...[outline, ...riftCracks(seed, outline)].flat().map(([, y]) => y));
    }),
  );

  it.each(SPECIES_IDS.flatMap((species) => [[species, 'land', 0], [species, 'sea', -50]] as const))(
    'keeps its cracks above the surface for the %s whale over the %s',
    (species, _, ground) => {
      const sim = createSim(() => ground, 12);
      sim.length = SPECIES[species].length;
      sim.camera = createCamera(sim.world.whale, cameraScaleFor(sim.length));
      requestStyle(sim.rift, 'lowPoly');
      step(sim);
      const { y, halfHeight } = sim.rift.pose!;
      expect(y + bottom * halfHeight).toBeGreaterThan(0);
    },
  );
});

describe('diving in with a dash', () => {
  const PLACES = [['air', 120, 0], ['sea', -40, -200]] as const;
  const STARTS = [['cruising', CRUISE_SPEED], ['slow', MIN_SPEED], ['dashing', DASH_SPEED], ['just after a dash', 55], ['still fast', 65]] as const;
  const cases = SPECIES_IDS.flatMap((species) =>
    PLACES.flatMap(([place, y, ground]) => STARTS.map(([start, speed]) => [species, place, start, y, ground, speed] as const)),
  );

  function createSwimmer(species: SpeciesId, altitude = 120, floor: FloorHeight = sea, speed = CRUISE_SPEED) {
    const sim = createSim(floor, altitude);
    const { whale } = sim.world;
    const { length, swim } = SPECIES[species];
    Object.assign(whale, { bodyLength: length, tempo: swim.tempo, speed });
    if (speed === DASH_SPEED) {
      // 押し続けてダッシュしている状態
      whale.dash = 1;
      whale.kick.held = true;
    }
    sim.length = length;
    sim.camera = createCamera(whale, cameraScaleFor(length));
    return sim;
  }

  /** 裂け目が開いてから、頭が入るまでと、切り替わるまでの秒数 */
  function dive(sim: Sim, dt = 1 / 60) {
    requestStyle(sim.rift, 'lowPoly');
    step(sim, dt);
    const enter = runUntil(sim, () => sim.events.includes('enter'), dt);
    const speed = sim.world.whale.speed;
    const rest = runUntil(sim, () => sim.events.includes('switch'), dt);
    return { enter, switched: enter + rest, speed };
  }

  it.each(cases)('puts the head in at speed, after the rift has opened, for the %s whale in the %s, %s', (species, place, _, y, ground, speed) => {
    const sim = createSwimmer(species, y, () => ground, speed);
    const { enter, switched, speed: at } = dive(sim);
    expect(enter).toBeGreaterThanOrEqual(OPEN_SECONDS - 0.02);
    expect(enter).toBeLessThan(1.25);
    expect(switched).toBeLessThan(place === 'air' ? 2.2 : 2.6);
    expect(at).toBeGreaterThan(65);
  });

  it.each(SPECIES_IDS)('beats the tail of the %s whale before the head goes in', (species) => {
    const sim = createSwimmer(species);
    requestStyle(sim.rift, 'lowPoly');
    step(sim);
    let strongest = 0;
    const phase = sim.world.whale.swimPhase;
    runUntil(sim, () => {
      strongest = Math.max(strongest, sim.world.whale.kick.amount);
      return sim.events.includes('enter');
    });
    expect(strongest).toBeGreaterThan(0.6);
    expect((sim.world.whale.swimPhase - phase) * sim.world.whale.tempo).toBeGreaterThan(1.5 * 2 * Math.PI);
  });

  it.each(SPECIES_IDS)('takes the same seconds for the %s whale with large time steps, inside the opening', (species) => {
    const quick = dive(createSwimmer(species));
    const slow = createSwimmer(species);
    const taken = dive(slow, MAX_DT);
    expect(Math.abs(taken.switched - quick.switched)).toBeLessThan(0.2);
    const pose = slow.rift.pose!;
    const { camera } = inputOf(slow);
    expect(Math.abs(camera.position.y - pose.y)).toBeLessThan(0.65 * pose.halfHeight);
  });

  function handBack(sim: Sim, held: boolean) {
    requestStyle(sim.rift, 'lowPoly');
    runUntil(sim, () => sim.events.includes('switch'));
    sim.dashHeld = held ? 1 : 0;
    runUntil(sim, () => sim.events.includes('close'));
    const { whale } = sim.world;
    const controls: Controls = { turn: 0, climb: 0, throttle: 0, dash: held ? 1 : 0 };
    const sample = () => ({ speed: whale.speed, pitch: bodyPitch(whale), dash: whale.dash, kick: whale.kick.left });
    const samples = [sample()];
    for (let t = 0; t < 3; t += 1 / 60) {
      stepWorld(sim.world, controls, 1 / 60, sim.floor);
      samples.push(sample());
    }
    return samples;
  }

  it('eases out of the dash by the time the controls come back, and slows down smoothly from there', () => {
    const samples = handBack(createSwimmer('humpback'), false);
    expect(samples[0].speed).toBeLessThan(50);
    expect(samples[0].speed).toBeGreaterThan(CRUISE_SPEED);
    samples.slice(1).forEach((now, i) => {
      const before = samples[i];
      expect(now.speed).toBeLessThanOrEqual(before.speed);
      expect(before.speed - now.speed).toBeLessThan(2.5);
      expect(Math.abs(now.pitch - before.pitch)).toBeLessThan(0.02);
      expect(Math.abs(now.dash - before.dash)).toBeLessThan(0.05);
    });
    expect(samples.at(-1)!.speed).toBeLessThan(20);
  });

  it('keeps dashing without a second kick while the player holds the button', () => {
    const samples = handBack(createSwimmer('humpback'), true);
    expect(Math.min(...samples.map((sample) => sample.speed))).toBeGreaterThan(70);
    expect(Math.max(...samples.map((sample) => sample.kick))).toBe(0);
  });

  it('dives again with a fresh kick when the next style takes a while to get ready', () => {
    const sim = createSwimmer('humpback');
    requestStyle(sim.rift, 'lowPoly');
    step(sim);
    requestStyle(sim.rift, 'realistic');
    runUntil(sim, () => sim.events.includes('close'));
    expect(sim.world.whale.speed).toBeLessThan(50);
    for (let t = 0; t < 1; t += 1 / 60) step(sim, 1 / 60, false);
    sim.events.length = 0;
    step(sim);
    let strongest = 0;
    runUntil(sim, () => {
      strongest = Math.max(strongest, sim.world.whale.kick.amount);
      return sim.events.includes('enter');
    });
    expect(strongest).toBeGreaterThan(0.6);
    expect(sim.world.whale.speed).toBeGreaterThan(65);
  });

  it.each(SPECIES_IDS)('lets the %s whale through when it was climbing to the surface', (species) => {
    const sim = createSwimmer(species, -8, () => -60, DASH_SPEED);
    sim.world.whale.pitch = sim.world.whale.targetPitch = 0.6;
    requestStyle(sim.rift, 'lowPoly');
    const offset = (y: number) => Math.abs(y - sim.rift.pose!.y) / sim.rift.pose!.halfHeight;
    runUntil(sim, () => sim.rift.pose !== null && riftDistance(sim.rift.pose, inputOf(sim).whale.position) >= 0);
    expect(offset(sim.world.whale.position.y)).toBeLessThan(0.75);
    runUntil(sim, () => sim.events.includes('switch'));
    expect(offset(inputOf(sim).camera.position.y)).toBeLessThan(0.75);
  });
});

describe('the small ring which waits for the rift', () => {
  const PLACES = [['air', 120, 0], ['low', 13, 0], ['sea', -40, -200]] as const;

  function swimmer(species: SpeciesId, altitude: number, floor: FloorHeight, speed: number) {
    const sim = createSim(floor, altitude);
    const { whale } = sim.world;
    const { length, swim } = SPECIES[species];
    Object.assign(whale, { bodyLength: length, tempo: swim.tempo, speed });
    sim.length = length;
    sim.camera = createCamera(whale, cameraScaleFor(length));
    return sim;
  }

  const ringOf = (sim: Sim, { dt = 1 / 60, progress = 0, quick = false, calm = false } = {}) =>
    waitRift(sim.rift, { ...inputOf(sim), progress, quick, calm }, dt);

  /** クジラの中心から、輪の面までの前向きの距離 */
  const ahead = (sim: Sim, ring: NonNullable<ReturnType<typeof ringOf>>) => -riftDistance(ring, inputOf(sim).whale.position);

  it('is there only while the next style is being prepared', () => {
    const sim = createSim();
    expect(ringOf(sim)).toBeNull();
    requestStyle(sim.rift, 'lowPoly');
    expect(ringOf(sim)).not.toBeNull();
    step(sim);
    expect(ringOf(sim)).toBeNull();
  });

  it.each(SPECIES_IDS.flatMap((species) =>
    PLACES.flatMap(([place, y, ground]) =>
      [MIN_SPEED, CRUISE_SPEED, DASH_SPEED].flatMap((speed) =>
        [0, 1].map((turn) => [species, place, speed, turn, y, ground] as const))),
  ))('stays beyond the head of the %s whale in the %s at %d, turning %d', (species, _, speed, turn, y, ground) => {
    const sim = swimmer(species, y, () => ground, speed);
    sim.dashHeld = speed === DASH_SPEED ? 1 : 0;
    requestStyle(sim.rift, 'lowPoly');
    // イッカクの牙は、体長の半分より 3 m 先まで届く
    const head = sim.length / 2 + 3;
    for (let i = 0; i < 90; i++) {
      sim.world.whale.targetYaw = sim.world.whale.yaw + turn;
      if (i === 45) sim.dashHeld = 1;
      step(sim, 1 / 60, false);
      const ring = ringOf(sim)!;
      expect(ahead(sim, ring)).toBeGreaterThan(head);
      expect(ring.yaw).toBeCloseTo(sim.world.whale.yaw);
    }
  });

  it('moves smoothly over ground which changes all at once', () => {
    const sim = createSim((x) => (x > 100 ? 80 : 0), 20);
    requestStyle(sim.rift, 'lowPoly');
    let last: number | null = null;
    for (let i = 0; i < 300; i++) {
      step(sim, 1 / 60, false);
      const height = ringOf(sim)!.y - sim.world.whale.position.y;
      if (last !== null) expect(Math.abs(height - last)).toBeLessThan(6);
      last = height;
    }
  });

  it('grows out from a small size as it appears', () => {
    const sim = createSim();
    requestStyle(sim.rift, 'lowPoly');
    const first = ringOf(sim)!.halfHeight;
    for (let i = 0; i < 30; i++) ringOf(sim);
    expect(first).toBeLessThan(ringOf(sim)!.halfHeight * 0.6);
    expect(first).toBeGreaterThan(0);
  });

  it.each(SPECIES_IDS)('stays small beside the rift which opens for the %s whale', (species) => {
    const sim = swimmer(species, 120, sea, CRUISE_SPEED);
    requestStyle(sim.rift, 'lowPoly');
    for (let i = 0; i < 180; i++) ringOf(sim, { progress: 1 });
    const { halfHeight } = ringOf(sim, { progress: 1 })!;
    step(sim);
    expect(halfHeight).toBeLessThanOrEqual(0.2 * sim.rift.pose!.halfHeight);
    expect(halfHeight).toBeGreaterThanOrEqual(0.1 * sim.rift.pose!.halfHeight);
  });

  it('appears and grows without moving in between when motion is to be reduced', () => {
    const sim = createSim();
    requestStyle(sim.rift, 'lowPoly');
    const first = ringOf(sim, { calm: true })!.halfHeight;
    for (let i = 0; i < 30; i++) ringOf(sim, { calm: true });
    expect(ringOf(sim, { calm: true })!.halfHeight).toBe(first);
    const grown = ringOf(sim, { calm: true, progress: 1 })!.halfHeight;
    expect(ringOf(sim, { calm: true, progress: 1 })!.halfHeight).toBe(grown);
    expect(grown).toBeGreaterThan(first);
  });

  it('grows as the preparation advances', () => {
    const sim = createSim();
    requestStyle(sim.rift, 'lowPoly');
    for (let i = 0; i < 60; i++) ringOf(sim);
    const small = ringOf(sim)!.halfHeight;
    for (let i = 0; i < 120; i++) ringOf(sim, { progress: 1 });
    expect(ringOf(sim)!.halfHeight).toBeGreaterThan(small);
  });

  it('shows only after a while for a style which opens at once', () => {
    const sim = createSim();
    requestStyle(sim.rift, 'lowPoly');
    for (let t = 0; t < 0.28; t += 1 / 60) expect(ringOf(sim, { quick: true })).toBeNull();
    for (let t = 0; t < 0.1; t += 1 / 60) ringOf(sim, { quick: true });
    expect(ringOf(sim, { quick: true })).not.toBeNull();
  });

  it('is hidden while the camera looks back from beyond the whale', () => {
    const sim = createSim();
    requestStyle(sim.rift, 'lowPoly');
    for (const [lookYaw, shown] of [[0, true], [Math.PI / 2, true], [Math.PI, false]] as const) {
      sim.camera.lookYaw = lookYaw;
      sim.camera.distance = sim.camera.targetDistance = 90;
      stepCamera(sim.camera, sim.world.whale, { freeLook: true, title: false }, 0, sea);
      expect(ringOf(sim) !== null).toBe(shown);
    }
  });

  it('is where the rift starts to open from', () => {
    const sim = createSim();
    requestStyle(sim.rift, 'lowPoly');
    for (let i = 0; i < 60; i++) {
      step(sim, 1 / 60, false);
      ringOf(sim, { progress: 0.5 });
    }
    const ring = ringOf(sim, { dt: 0, progress: 0.5 })!;
    const before = ahead(sim, ring);
    step(sim);
    const { from } = sim.rift;
    expect(ahead(sim, from!)).toBeCloseTo(before, 0);
    expect(from!.halfHeight).toBeCloseTo(ring.halfHeight, 1);
    expect(from!.y).toBeCloseTo(ring.y, 0);
  });

  it.each([
    ['a ring which has just appeared', false, 6],
    ['a ring shown late', true, 22],
  ])('opens from the size which was shown when motion is to be reduced, from %s', (_, quick, frames) => {
    const sim = createSim();
    requestStyle(sim.rift, 'lowPoly');
    let shown = 0;
    for (let i = 0; i < frames; i++) shown = ringOf(sim, { quick, calm: true })?.halfHeight ?? 0;
    step(sim);
    expect(sim.rift.from!.halfHeight).toBeCloseTo(shown, 1);
  });

  it('gives the rift somewhere to open from though it has never appeared', () => {
    const sim = createSim();
    requestStyle(sim.rift, 'lowPoly');
    step(sim);
    expect(sim.rift.from!.halfHeight).toBeLessThan(sim.rift.pose!.halfHeight);
  });

  it('keeps its place in the world across a rebase of the origin', () => {
    const sim = createSim();
    sim.world.whale.position.x = 1020;
    sim.camera = createCamera(sim.world.whale);
    requestStyle(sim.rift, 'lowPoly');
    const before = ahead(sim, ringOf(sim)!);
    for (let i = 0; i < 120; i++) step(sim, 1 / 60, false);
    expect(sim.world.origin.x).toBeGreaterThan(0);
    expect(ahead(sim, ringOf(sim, { dt: 0 })!)).toBeCloseTo(before, -1);
  });
});
