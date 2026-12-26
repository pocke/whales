import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { buildWhaleMesh } from '../whale/buildMesh';
import { individualOf } from '../whale/individual';
import { shapeOf, SPECIES } from '../whale/species';
import { bodyHull } from './bodyHull';
import { anchorShift, ANCHOR_WRAP, createAnchor, MAX_BODIES } from './anchored';
import { orientBody } from './orientation';
import { createInstance, type WhaleInstance } from './whale';

const whaleAt = (x: number, y: number, z: number, seed = 1): WhaleInstance => {
  const instance = createInstance(individualOf('humpback', seed));
  instance.position = { x, y, z };
  return instance;
};

const lookingDown = (x = 0, y = 0, z = 0) => {
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 2, 40000);
  camera.position.set(x, y, z);
  camera.lookAt(x + 1, y, z);
  camera.updateMatrixWorld();
  return camera;
};
const source = { depthTexture: null } as unknown as THREE.WebGLRenderTarget;

/** surfaceAt が uniform から体の座標を求める計算 */
function bodyCoord(uniforms: ReturnType<typeof createAnchor>['uniforms'], world: THREE.Vector3) {
  const place = uniforms.bodyPlace.value[0]!;
  const turn = uniforms.bodyTurn.value[0]!;
  const swim = uniforms.bodySwim.value[0]!;
  const q = world
    .clone()
    .sub(new THREE.Vector3(place.x, place.y, place.z))
    .applyQuaternion(new THREE.Quaternion(turn.x, turn.y, turn.z, turn.w))
    .divideScalar(place.w);
  const u = q.x / swim.w;
  const k = Math.min(1, Math.max(0, (0.21 - u) / 0.71));
  return [q.x, q.y - swim.x * k * k * Math.sin(swim.y + u * 3.9), q.z - swim.z * u * u * swim.w * 0.28];
}

vi.mock('./bodyHull', { spy: true });

describe('体の座標', () => {
  it('しなって傾いた体の表面の点から、しなる前のメッシュの点に戻る', () => {
    const whale = whaleAt(100, 50, -30);
    Object.assign(whale, { yaw: 2.1, pitch: 0.4, roll: -0.7, swimPhase: 1.3, swimStrength: 1.2, turnBend: 0.3 });
    const { length } = shapeOf('humpback', whale.individual.variant);
    const anchor = createAnchor();
    anchor.follow({ x: 0, z: 0 }, [whale], whale);
    anchor.setView(lookingDown(60, 50, -30), source);
    const object = new THREE.Object3D();
    orientBody(object, whale.yaw, whale.pitch, whale.roll);
    for (const x of [0.4, 0, -0.3, -0.45]) {
      const rest = new THREE.Vector3(x * length, 0.03 * length, 0.05 * length);
      // whale.ts の頂点シェーダーと同じ順に、しならせて、個体の大きさにして、向きを付ける
      const u = rest.x / length;
      const k = Math.min(1, Math.max(0, (0.21 - u) / 0.71));
      const amplitude = (whale.swimStrength * SPECIES.humpback.swim.amplitude * length) / 14;
      const phase = whale.swimPhase * SPECIES.humpback.swim.tempo;
      const bent = rest.clone();
      bent.y += amplitude * k * k * Math.sin(phase + u * 3.9);
      bent.z += whale.turnBend * u * u * length * 0.28;
      const world = bent.multiplyScalar(whale.individual.scale).applyQuaternion(object.quaternion).add(whale.position);

      const back = bodyCoord(anchor.uniforms, world);
      expect(back[0]).toBeCloseTo(rest.x, 6);
      expect(back[1]).toBeCloseTo(rest.y, 6);
      expect(back[2]).toBeCloseTo(rest.z, 6);
    }
  });

  it('イッカクの牙の先まで、体かどうかを調べる距離に入る', () => {
    const whale = createInstance({ ...individualOf('narwhal', 1), variant: 'male', tusk: 1 });
    const mesh = buildWhaleMesh('narwhal', 'male', 'mid');
    let furthest = 0;
    for (let i = 0; i < mesh.positions.length; i += 3) {
      furthest = Math.max(furthest, Math.hypot(mesh.positions[i]!, mesh.positions[i + 1]!, mesh.positions[i + 2]!));
    }
    const anchor = createAnchor();
    anchor.follow({ x: 0, z: 0 }, [whale], whale);
    anchor.setView(lookingDown(-30), source);
    expect(anchor.uniforms.bodyRange.value[0]!.z).toBeGreaterThanOrEqual(furthest * whale.individual.scale);
  });
});

describe('模様を読む座標', () => {
  it('原点の移動や長い距離の折り返しで、模様が飛ばない', () => {
    const phase = (origin: number, relative: number, size: number) => {
      const t = (anchorShift(origin) + relative) / size;
      return t - Math.floor(t);
    };
    for (let size = 0.25; size <= ANCHOR_WRAP; size *= 2) {
      // 同じ場所を、原点の移動の前後と、折り返しの手前と先で読む
      for (const origin of [1024, ANCHOR_WRAP - 1024, -ANCHOR_WRAP, 5 * ANCHOR_WRAP]) {
        expect(phase(origin + 1024, 7.3 - 1024, size)).toBeCloseTo(phase(origin, 7.3, size), 6);
      }
    }
  });
});

describe('体として扱うクジラ', () => {
  const follow = (anchor: ReturnType<typeof createAnchor>, list: WhaleInstance[], own: WhaleInstance) => {
    anchor.follow({ x: 0, z: 0 }, list, own);
    anchor.setView(lookingDown(), source);
    const { bodyCount, bodyPlace } = anchor.uniforms;
    return bodyPlace.value.slice(0, bodyCount.value).map((v) => Math.round(v.x));
  };

  it('プレイヤーと、画面で大きく見える順の他のクジラを選ぶ', () => {
    const own = whaleAt(40, 0, 0);
    const far = [900, 100, 500, 60, 700].map((d, i) => whaleAt(d, 0, 0, i + 2));
    expect(follow(createAnchor(), [own, ...far], own)).toEqual([40, 60, 100, 500]);
  });

  it('カメラの後ろや画面の外のクジラは、近くても選ばない', () => {
    const own = whaleAt(40, 0, 0);
    const behind = whaleAt(-30, 0, 0, 2);
    const beside = whaleAt(30, 0, 500, 3);
    const seen = whaleAt(600, 0, 0, 4);
    expect(follow(createAnchor(), [own, behind, beside, seen], own)).toEqual([40, 600]);
  });

  it('画面の端から体長ぶん外にいるクジラは、体の枠を使わない', () => {
    const own = whaleAt(35, 0, 0);
    const half = Math.atan(Math.tan(Math.PI / 6) * (16 / 9));
    const length = own.individual.length;
    const beside = [30, 32, 34].map((x) => whaleAt(x, 0, x * Math.tan(half) + length / Math.cos(half), 1));
    expect(follow(createAnchor(), [own, ...beside, whaleAt(400, 0, 0, 2)], own)).toEqual([35, 400]);
  });

  it('体を囲む形は、選んだクジラの分だけ作る', () => {
    vi.mocked(bodyHull).mockClear();
    const own = whaleAt(40, 0, 0);
    const behind = Array.from({ length: 20 }, (_, i) => whaleAt(-100 - i * 20, 0, 0, i + 10));
    follow(createAnchor(), [own, ...behind, ...[60, 80, 100, 120, 140].map((d) => whaleAt(d, 0, 0, 2))], own);
    expect(vi.mocked(bodyHull).mock.calls.length).toBeLessThanOrEqual(MAX_BODIES);
  });

  it('同じくらいの大きさのクジラは、前のコマで選んだ方を選び続ける', () => {
    const anchor = createAnchor();
    const own = whaleAt(40, 0, 0);
    const pod = [60, 70, 100].map((d) => whaleAt(d, 0, 0, 2));
    const rival = whaleAt(105, 0, 0, 2);
    expect(follow(anchor, [own, ...pod, rival], own)).toEqual([40, 60, 70, 100]);
    rival.position = { x: 97, y: 0, z: 0 };
    expect(follow(anchor, [own, ...pod, rival], own)).toEqual([40, 60, 70, 100]);
  });

  it('クジラを隠している間は、プレイヤーの場所を体として扱わない', () => {
    const own = whaleAt(40, 0, 0);
    expect(follow(createAnchor(), [whaleAt(100, 0, 0, 2)], own)).toEqual([100]);
  });

  it('透けて消えかけたクジラは選ばない', () => {
    const own = whaleAt(40, 0, 0);
    const fading = whaleAt(60, 0, 0, 2);
    fading.opacity = 0.2;
    expect(follow(createAnchor(), [own, fading], own)).toEqual([40]);
  });
});
