import { describe, expect, it } from 'vitest';
import { individualOf, type Individual } from '../whale/individual';
import { SPECIES, type SpeciesId } from '../whale/species';
import { cameraScaleFor, createCamera, stepCamera } from './camera';
import { wrapAngle } from './math';
import { createWhale } from './flight';
import { chooseSwimmer, createSwap, openHeading, stepSwap, swapping, type Swap, type SwapMember } from './swap';

/** 1920x1080 の画面で、定位置からパネルの縁まで */
const WIDE = 0.83;
/** 縦長のスマートフォン */
const TALL = 0.36;
const DT = 1 / 60;

const whale = (species: SpeciesId, seed = 1) => individualOf(species, seed);
const start = (individual: Individual, halfTan = WIDE, lookYaw = -2.3) => {
  const swap = createSwap(individual, { lookYaw, swimPhase: 0 });
  stepSwap(swap, DT, halfTan);
  return swap;
};

function run(swap: Swap, seconds: number, each?: (time: number) => void, halfTan = WIDE, dt = DT) {
  for (let i = 1; i <= Math.round(seconds / dt); i++) {
    stepSwap(swap, dt, halfTan);
    each?.(i * dt);
  }
}

/** 定位置のクジラを yaw = 0 で原点に置いたときの、カメラから見た位置 */
function view(swap: Swap, member: SwapMember, along = 0) {
  const still = createWhale();
  const camera = createCamera(still, swap.scale);
  camera.lookYaw = swap.lookYaw;
  stepCamera(camera, still, { freeLook: true, title: false }, DT, () => -Infinity);
  const { position, target } = camera;
  const forward = { x: target.x - position.x, y: target.y - position.y, z: target.z - position.z };
  const norm = Math.hypot(forward.x, forward.y, forward.z);
  const flat = Math.hypot(forward.x, forward.z);
  const to = { x: still.position.x + member.offset + along - position.x, y: still.position.y - position.y, z: still.position.z - position.z };
  const depth = (to.x * forward.x + to.y * forward.y + to.z * forward.z) / norm;
  const side = (to.z * forward.x - to.x * forward.z) / flat;
  return { depth, side, distance: Math.hypot(to.x, to.y, to.z) };
}

/** 鼻先から尾の先まで、画面の左右の外にあるか */
const offScreen = (swap: Swap, member: SwapMember, halfTan = WIDE) =>
  [-0.5, 0, 0.5].every((at) => {
    const { depth, side } = view(swap, member, at * member.individual.length);
    return depth <= 0 || Math.abs(side) > depth * halfTan;
  });

const PAIRS: [SpeciesId, SpeciesId][] = [
  ['blue', 'narwhal'],
  ['narwhal', 'blue'],
  ['humpback', 'humpback'],
  ['sperm', 'orca'],
  ['orca', 'sperm'],
];

describe('選択画面のクジラの入れ替わり', () => {
  it('選び直すまでは、定位置のまま周りを回る', () => {
    const swap = start(whale('humpback'));
    const { lookYaw } = swap;
    run(swap, 2);

    expect(swap.members).toHaveLength(1);
    expect(swap.members[0]!.offset).toBe(0);
    expect(swap.members[0]!.opacity).toBe(1);
    expect(swap.members[0]!.kick.amount).toBe(0);
    expect(swapping(swap)).toBe(false);
    expect(swap.lookYaw - lookYaw).toBeCloseTo(0.7, 1);
  });

  it('同じ個体を選び直しても何も起きない', () => {
    const swap = start(whale('humpback'));
    chooseSwimmer(swap, whale('humpback'));

    expect(swapping(swap)).toBe(false);
  });

  it.each(PAIRS)('%s から %s へは、前へ泳ぎ去るのと後ろから来るのが 2 秒で終わる', (from, to) => {
    for (const halfTan of [WIDE, TALL]) {
      const swap = start(whale(from), halfTan);
      chooseSwimmer(swap, whale(to, 2));
      const [leaving, arriving] = swap.members;
      let last = 0;
      run(swap, 2, () => {
        if (!swap.members.includes(leaving!)) return;
        expect(leaving!.offset).toBeGreaterThanOrEqual(last);
        last = leaving!.offset;
      }, halfTan);

      expect(swap.members).toEqual([arriving]);
      expect(arriving!.offset).toBeCloseTo(0);
      expect(arriving!.opacity).toBe(1);
      expect(swapping(swap)).toBe(false);
    }
  });

  it.each(PAIRS)('%s から %s へは、次のクジラが画面の外に現れる', (from, to) => {
    for (const halfTan of [TALL, WIDE, 1.11]) {
      for (let lookYaw = -3.1; lookYaw <= 3.1; lookYaw += 0.15) {
        const swap = start(whale(from), halfTan, lookYaw);
        chooseSwimmer(swap, whale(to, 2));
        const arriving = swap.members.at(-1)!;
        let shown: boolean | undefined;
        run(swap, 0.6, () => {
          if (shown === undefined && arriving.opacity > 0) shown = !offScreen(swap, arriving, halfTan);
        }, halfTan);

        expect(shown, `halfTan ${halfTan} lookYaw ${lookYaw.toFixed(2)}`).toBe(false);
      }
    }
  });

  const SPECIES_ORDER: SpeciesId[] = ['narwhal', 'orca', 'blue', 'blue', 'humpback', 'sperm', 'sperm', 'orca', 'orca', 'narwhal'];

  it.each([0.3, 0.45, 0.5, 0.6])('%s 秒ごとに選び直しても、画面に見えているクジラは消えず、透けたまま泳がない', (every) => {
    for (const halfTan of [TALL, WIDE]) {
      const swap = start(whale('blue'), halfTan);
      const faint = new Map<SwapMember, number>();
      let most = 0;
      const watch = () => {
        most = Math.max(most, swap.members.length);
        for (const member of swap.members) {
          const near = member.offset < 0.8 * member.reach;
          const seen = member.left !== null && near && !offScreen(swap, member, halfTan);
          faint.set(member, seen && member.opacity < 1 ? (faint.get(member) ?? 0) + DT : 0);
          expect(faint.get(member)).toBeLessThan(0.2);
        }
      };
      SPECIES_ORDER.forEach((species, i) => {
        const before = [...swap.members];
        chooseSwimmer(swap, whale(species, i + 2));
        for (const member of before) {
          if (swap.members.includes(member) || member.opacity === 0) continue;
          expect(offScreen(swap, member, halfTan)).toBe(true);
        }
        run(swap, every, watch, halfTan);
      });

      expect(most).toBeLessThanOrEqual(4);
    }
  });

  it('演出の途中で画面が広くなったら、去るクジラは広くなった画面の外まで泳ぐ', () => {
    const swap = start(whale('blue'), TALL);
    chooseSwimmer(swap, whale('orca'));
    const [leaving] = swap.members;
    run(swap, 0.5, undefined, TALL);
    let last = false;
    run(swap, 2, () => {
      if (swap.members.includes(leaving!)) last = offScreen(swap, leaving!, 1.11) || leaving!.opacity < 0.5;
    }, 1.11);

    expect(swap.members).not.toContain(leaving);
    expect(last).toBe(true);
    expect(leaving!.offset).toBeGreaterThanOrEqual(leaving!.reach);
    expect(leaving!.reach).toBeGreaterThan(40);
  });

  it.each(PAIRS)('%s から %s へは、2 頭の体が重ならない', (from, to) => {
    const swap = start(whale(from));
    chooseSwimmer(swap, whale(to, 2));
    run(swap, 2, () => {
      const [a, b] = swap.members;
      if (!b || b.opacity === 0) return;
      expect(a!.offset - b.offset).toBeGreaterThanOrEqual((a!.individual.length + b.individual.length) / 2);
    });
  });

  it.each(PAIRS)('%s から %s へは、どちらもカメラを突き抜けない', (from, to) => {
    for (let lookYaw = -3.1; lookYaw <= 3.1; lookYaw += 0.2) {
      const swap = start(whale(from), WIDE, lookYaw);
      chooseSwimmer(swap, whale(to, 2));
      run(swap, 2, () => {
        for (const member of swap.members) {
          if (member.opacity === 0) continue;
          const { length } = member.individual;
          for (let at = -0.5; at <= 0.5; at += 0.25) {
            expect(view(swap, member, at * length).distance).toBeGreaterThan(0.2 * length + 2);
          }
        }
      });
    }
  });

  it('尾を打って出ていき、尾を打って入ってくる', () => {
    const swap = start(whale('humpback'));
    chooseSwimmer(swap, whale('orca'));
    const [leaving, arriving] = swap.members;
    const peak = [0, 0];
    const phase = [leaving!.swimPhase, arriving!.swimPhase];
    run(swap, 2, () => {
      [leaving!, arriving!].forEach((member, i) => {
        peak[i] = Math.max(peak[i]!, member.kick.amount);
        expect(member.swimPhase - phase[i]!).toBeGreaterThanOrEqual(0);
        expect(member.swimPhase - phase[i]!).toBeLessThan(0.6);
        phase[i] = member.swimPhase;
      });
    });

    expect(peak[0]).toBeGreaterThan(0.6);
    expect(peak[1]).toBeGreaterThan(0.6);
    expect(arriving!.kick.amount).toBeLessThan(0.1);
  });

  it('大きいクジラから小さいクジラへ替えても、画面からクジラがいなくなる間を空けない', () => {
    const swap = start(whale('blue'));
    chooseSwimmer(swap, whale('narwhal', 2));
    let empty = 0;
    run(swap, 2, () => {
      if (swap.members.every((member) => member.opacity === 0 || offScreen(swap, member))) empty += DT;
    });

    expect(empty).toBeLessThan(0.2);
  });

  it.each([WIDE, TALL])('大きいクジラから小さいクジラへ替えると、去るクジラが画面の外へ出るまでカメラは近付かない (%s)', (halfTan) => {
    const swap = start(whale('blue'), halfTan);
    chooseSwimmer(swap, whale('narwhal'));
    const leaving = swap.members[0]!;
    let closest = Infinity;
    run(swap, 2, () => {
      if (swap.members.includes(leaving) && !offScreen(swap, leaving, halfTan)) closest = Math.min(closest, swap.scale);
    }, halfTan);
    run(swap, 2, undefined, halfTan);

    expect(closest).toBeGreaterThan(cameraScaleFor(SPECIES.blue.length) - 0.01);
    expect(swap.scale).toBeCloseTo(cameraScaleFor(SPECIES.narwhal.length), 1);
  });

  it('カメラは真横へ回り込みながら、次の体の大きさの距離へ滑らかに移る', () => {
    const swap = start(whale('blue'));
    chooseSwimmer(swap, whale('narwhal'));
    let { scale, lookYaw } = swap;
    run(swap, 3, () => {
      expect(Math.abs(swap.scale - scale)).toBeLessThan(0.05);
      expect(Math.abs(swap.lookYaw - lookYaw)).toBeLessThan(0.07);
      ({ scale, lookYaw } = swap);
    });

    expect(swap.scale).toBeCloseTo(cameraScaleFor(SPECIES.narwhal.length), 1);
    expect(Math.abs(swap.lookYaw + Math.PI / 2)).toBeLessThan(0.3);
  });

  describe('動きを減らす', () => {
    const calm = (individual: Individual, lookYaw = -2.3) => {
      const swap = createSwap(individual, { lookYaw, swimPhase: 0, calm: true });
      stepSwap(swap, DT, WIDE);
      return swap;
    };

    it('回り込みの一番速いところが、普段の半分より遅い', () => {
      const fastest = (swap: Swap) => {
        chooseSwimmer(swap, whale('orca'));
        let { lookYaw } = swap;
        let most = 0;
        run(swap, 3, () => {
          most = Math.max(most, Math.abs(wrapAngle(swap.lookYaw - lookYaw)) / DT);
          ({ lookYaw } = swap);
        });
        return most;
      };

      expect(fastest(calm(whale('humpback')))).toBeLessThan(fastest(start(whale('humpback'))) / 2);
    });

    it.each(PAIRS)('%s から %s へは、次のクジラが画面の外に現れて定位置に着き、カメラを突き抜けない', (from, to) => {
      for (let lookYaw = -3.1; lookYaw <= 3.1; lookYaw += 0.2) {
        const swap = calm(whale(from), lookYaw);
        chooseSwimmer(swap, whale(to, 2));
        const arriving = swap.members.at(-1)!;
        let shown: boolean | undefined;
        run(swap, 4, () => {
          if (shown === undefined && arriving.opacity > 0) shown = !offScreen(swap, arriving);
          for (const member of swap.members) {
            if (member.opacity === 0) continue;
            const { length } = member.individual;
            for (let at = -0.5; at <= 0.5; at += 0.25) {
              expect(view(swap, member, at * length).distance).toBeGreaterThan(0.2 * length + 2);
            }
          }
        });

        expect(shown, `lookYaw ${lookYaw.toFixed(2)}`).toBe(false);
        expect(swap.members).toEqual([arriving]);
      }
    });
  });

  it.each([false, true])('前のクジラが去り切った後、次が出る前に選び直しても止まらない (calm %s)', (calm) => {
    for (let wait = 0.5; wait <= 2.5; wait += 0.02) {
      const swap = createSwap(whale('humpback'), { lookYaw: -2.3, swimPhase: 0, calm });
      stepSwap(swap, DT, WIDE);
      chooseSwimmer(swap, whale('orca'));
      run(swap, 1.25);
      chooseSwimmer(swap, whale('orca', 2));
      run(swap, wait);
      chooseSwimmer(swap, whale('narwhal'));
      run(swap, 4);

      expect(swap.members.map((m) => m.individual.species)).toEqual(['narwhal']);
    }
  });

  it.each([
    [1, false],
    [-1, false],
    [1, true],
    [-1, true],
  ] as const)('回り込む側が %i に決まっていても、次のクジラは画面の外に現れる (calm %s)', (seaward, calm) => {
    for (const halfTan of [TALL, WIDE, 1.11]) {
      for (let lookYaw = -3.1; lookYaw <= 3.1; lookYaw += 0.15) {
        const swap = createSwap(whale('blue'), { lookYaw, swimPhase: 0, calm, seaward });
        stepSwap(swap, DT, halfTan);
        chooseSwimmer(swap, whale('blue', 2));
        const arriving = swap.members.at(-1)!;
        let shown: boolean | undefined;
        run(swap, 2.5, () => {
          if (shown === undefined && arriving.opacity > 0) shown = !offScreen(swap, arriving, halfTan);
        }, halfTan);

        expect(shown, `halfTan ${halfTan} lookYaw ${lookYaw.toFixed(2)}`).toBe(false);
      }
    }
  });

  it.each([0.05, 0.1, 0.3, 0.45, 0.5, 0.6, 0.9])('%s 秒ごとに選び直しても跳ばず、最後に選んだものだけが残る', (every) => {
    const swap = start(whale('blue'));
    const order: SpeciesId[] = ['narwhal', 'orca', 'blue', 'humpback', 'sperm', 'narwhal'];
    const seen = new Map<SwapMember, number>();
    let most = 0;
    const watch = () => {
      most = Math.max(most, swap.members.length);
      for (const member of swap.members) {
        const before = seen.get(member);
        if (before !== undefined && member.opacity > 0) {
          expect(Math.abs(member.offset - before)).toBeLessThan(300 * DT);
        }
        if (member.opacity > 0) seen.set(member, member.offset);
      }
      const [a, b, c] = swap.members;
      for (const [lead, follow] of [[a, b], [b, c]]) {
        if (!follow || follow.opacity === 0) continue;
        expect(lead!.offset - follow.offset).toBeGreaterThanOrEqual((lead!.individual.length + follow.individual.length) / 2);
      }
    };
    order.forEach((species, i) => {
      chooseSwimmer(swap, whale(species, i + 2));
      watch();
      run(swap, every, watch);
    });
    run(swap, 2.5, watch);

    expect(most).toBeLessThanOrEqual(4);
    expect(swap.members).toHaveLength(1);
    expect(swap.members[0]!.individual).toEqual(whale('narwhal', 7));
    expect(swap.members[0]!.offset).toBeCloseTo(0);
  });

  it('まだ画面に入っていない個体は、選び直すと出さずに飛ばす', () => {
    const swap = start(whale('humpback'));
    chooseSwimmer(swap, whale('orca'));
    run(swap, 0.2);
    chooseSwimmer(swap, whale('blue'));

    expect(swap.members.map((m) => m.individual.species)).toEqual(['humpback', 'blue']);
  });

  it('来る途中のクジラは、その場の位置と速さから去る', () => {
    const swap = start(whale('humpback'));
    chooseSwimmer(swap, whale('orca'));
    run(swap, 1.1);
    const coming = swap.members.at(-1)!;
    const { offset, speed } = coming;
    chooseSwimmer(swap, whale('blue'));
    stepSwap(swap, DT, WIDE);

    expect(swap.members).toContain(coming);
    expect(coming.offset).toBeGreaterThan(offset);
    expect(coming.offset - offset).toBeLessThan((speed + 30) * DT);
  });

  it('描画の間隔が変わっても、ほぼ同じように動く', () => {
    const at = (dt: number) => {
      const swap = start(whale('humpback'));
      chooseSwimmer(swap, whale('blue'));
      run(swap, 1, undefined, WIDE, dt);
      return swap;
    };
    const slow = at(1 / 30);
    const fast = at(1 / 120);

    expect(slow.members.at(-1)!.offset).toBeCloseTo(fast.members.at(-1)!.offset, 0);
    expect(Math.abs(slow.members[0]!.offset - fast.members[0]!.offset)).toBeLessThan(3);
    expect(slow.scale).toBeCloseTo(fast.scale, 2);
    expect(slow.lookYaw).toBeCloseTo(fast.lookYaw, 2);
  });
});

describe('山の近くでの入れ替わり', () => {
  /** 定位置の高さを 0 とした地面。前は 25 m から、後ろは -25 m から先が、定位置より 30 m 高い山 */
  const ridge = (along: number) => Math.min(30, Math.max(-20, (Math.abs(along) - 25) * 1.5));

  it.each(PAIRS)('%s から %s へは、去るクジラも来るクジラも山を通らず、定位置のクジラは動かない', (from, to) => {
    const swap = start(whale(from));
    chooseSwimmer(swap, whale(to));
    let lowest = Infinity;
    let steepest = 0;
    const last = new Map<SwapMember, { lift: number; offset: number }>();
    for (let i = 0; i < 180; i++) {
      stepSwap(swap, DT, WIDE, ridge);
      for (const member of swap.members) {
        const { lift, offset, opacity } = member;
        if (opacity === 0) continue;
        lowest = Math.min(lowest, lift - ridge(offset));
        const before = last.get(member);
        if (before) steepest = Math.max(steepest, Math.abs(lift - before.lift) - 1.5 * Math.abs(offset - before.offset));
        last.set(member, { lift, offset });
      }
    }
    expect(lowest).toBeGreaterThan(0);
    expect(steepest).toBeLessThan(0.01);
    expect(swap.members.map((m) => [m.lift, m.pitch])).toEqual([[0, 0]]);
  });

  /** 前だけに山があって、でこぼこしている */
  const crags = (along: number) => (along > 8 ? Math.min(40, (along - 8) * 2) + 6 * Math.sin(along / 3) : -20);

  it.each(PAIRS)('%s から %s へは、頭がうなずかず、定位置のクジラは傾かない', (from, to) => {
    const swap = start(whale(from));
    stepSwap(swap, DT, WIDE, crags);
    expect(swap.members[0]!.pitch).toBe(0);
    chooseSwimmer(swap, whale(to));
    const leaving = swap.members[0]!;
    let turn = 0;
    let fall = 0;
    const last = new Map<SwapMember, { pitch: number; lift: number }>();
    for (let i = 0; i < 180; i++) {
      stepSwap(swap, DT, WIDE, crags);
      for (const member of swap.members) {
        const before = last.get(member);
        if (before && member.opacity > 0) {
          turn = Math.max(turn, Math.abs(member.pitch - before.pitch));
          if (member === leaving) fall = Math.max(fall, before.lift - member.lift);
        }
        last.set(member, { pitch: member.pitch, lift: member.lift });
      }
    }
    expect(turn).toBeLessThan(0.15);
    expect(fall).toBe(0);
    expect(swap.members.map((m) => m.pitch)).toEqual([0]);
  });

  /** 定位置の前後 30 m から急に立ち上がる、定位置より 30 m 高い山 */
  const walls = (along: number) => Math.min(30, Math.max(-20, (Math.abs(along) - 30) * 3));

  it.each([
    ['humpback', 'orca', 'blue'],
    ['humpback', 'narwhal', 'blue'],
    ['humpback', 'narwhal', 'humpback'],
    ['narwhal', 'narwhal', 'blue'],
    ['narwhal', 'orca', 'blue'],
    ['orca', 'orca', 'blue'],
  ] as [SpeciesId, SpeciesId, SpeciesId][])('%s から %s、続けて %s を選んでも、見えているクジラは山を通らない', (first, second, third) => {
    for (const wait of [0.3, 0.4, 0.7, 3]) {
      const swap = start(whale(first));
      let lowest = Infinity;
      const watch = () => {
        for (const member of swap.members) {
          if (member.opacity > 0.3) lowest = Math.min(lowest, member.lift - walls(member.offset));
        }
      };
      for (const [species, seconds] of [
        [second, wait],
        [third, 3],
      ] as const) {
        chooseSwimmer(swap, whale(species, species === third ? 3 : 2));
        for (let i = 0; i < seconds / DT; i++) {
          stepSwap(swap, DT, WIDE, walls);
          watch();
        }
      }
      expect(lowest, `${wait}s`).toBeGreaterThan(0);
    }
  });

  it.each([
    ['humpback', 'blue'],
    ['narwhal', 'blue'],
    ['orca', 'humpback'],
  ] as [SpeciesId, SpeciesId][])('%s から %s へ替わる間に縦の画面を横に回しても、見えているクジラは山を通らない', (from, to) => {
    const [upright, sideways] = [0.36, 1.03];
    for (const turned of [0.3, 0.6, 0.9]) {
      const swap = start(whale(from));
      chooseSwimmer(swap, whale(to));
      let lowest = Infinity;
      for (let t = 0; t < 3; t += DT) {
        stepSwap(swap, DT, t < turned ? upright : sideways, walls);
        for (const member of swap.members) {
          if (member.opacity > 0.3) lowest = Math.min(lowest, member.lift - walls(member.offset));
        }
      }
      expect(lowest, `${turned}s`).toBeGreaterThan(0);
    }
  });

  it('地面が下にあれば、まっすぐ出入りする', () => {
    const swap = start(whale('humpback'));
    chooseSwimmer(swap, whale('orca'));
    for (let i = 0; i < 60; i++) {
      stepSwap(swap, DT, WIDE, () => -100);
      for (const member of swap.members) expect([member.lift, member.pitch]).toEqual([0, 0]);
    }
  });
});

describe('水中の入れ替わり', () => {
  /** 定位置は水深 16 m。前後 30 m から先は、水面下 14 m の浅瀬 */
  const shelf = (along: number) => (Math.abs(along) > 30 ? 2 : -20);
  const surface = () => 16;

  it.each(PAIRS)('%s から %s へは、浅瀬を越えても水面より上に出ない', (from, to) => {
    const swap = start(whale(from));
    chooseSwimmer(swap, whale(to, 2));
    let highest = -Infinity;
    let lowest = Infinity;
    for (let i = 0; i < 180; i++) {
      stepSwap(swap, DT, WIDE, shelf, surface);
      for (const { opacity, lift, offset, individual } of swap.members) {
        if (opacity === 0) continue;
        highest = Math.max(highest, lift + individual.length * 0.1);
        if (Math.abs(offset) > 40) lowest = Math.min(lowest, lift - shelf(offset));
      }
    }
    expect(highest).toBeLessThan(16);
    expect(lowest).toBeGreaterThan(0);
    expect(swap.members.map((m) => [m.lift, m.pitch])).toEqual([[0, 0]]);
  });

  /** 原点から angle の向きに along 進んだ点が、x = -20 より岸側なら陸 */
  const coast = (angle: number, along: number) => (Math.cos(angle) * along < -20 ? 30 : -100);

  it('岸が前後に掛かる向きなら、岸に沿う向きへ変えて、カメラは沖側へ回す', () => {
    const { yaw, side } = openHeading(0, -15, coast);
    expect(Math.abs(yaw)).toBeCloseTo(Math.PI / 2);
    const swap = createSwap(whale('humpback'), { lookYaw: -2.3, swimPhase: 0, seaward: side });
    chooseSwimmer(swap, whale('blue'));
    run(swap, 3);
    // カメラは、見る向き (体の向き + lookYaw) の反対側にある
    const camera = yaw + swap.lookYaw + Math.PI;
    expect(Math.cos(camera) * 40).toBeGreaterThan(-20);
    expect(Math.sign(swap.side)).toBe(side);
  });

  it('沖と、水面より上では、向きを変えない', () => {
    expect(openHeading(1, -15, () => -100)).toEqual({ yaw: 1, side: 0 });
    expect(openHeading(0, 20, coast)).toEqual({ yaw: 0, side: 0 });
  });
});
