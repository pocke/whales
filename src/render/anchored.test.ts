import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { individualOf } from '../whale/individual';
import { shapeOf, SPECIES } from '../whale/species';
import { anchorShift, ANCHOR_WRAP, bodyCoord, createAnchor, MAX_BODIES } from './anchored';
import { orientBody } from './orientation';
import { createInstance, type WhaleInstance } from './whale';

const whaleAt = (x: number, y: number, z: number, seed = 1): WhaleInstance => {
  const instance = createInstance(individualOf('humpback', seed));
  instance.position = { x, y, z };
  return instance;
};

describe('体の座標', () => {
  it('しなって傾いた体の表面の点から、しなる前のメッシュの点に戻る', () => {
    const whale = whaleAt(100, 50, -30);
    Object.assign(whale, { yaw: 2.1, pitch: 0.4, roll: -0.7, swimPhase: 1.3, swimStrength: 1.2, turnBend: 0.3 });
    const { length } = shapeOf('humpback', whale.individual.variant);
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

      const back = bodyCoord(whale, world);
      expect(back[0]).toBeCloseTo(rest.x, 6);
      expect(back[1]).toBeCloseTo(rest.y, 6);
      expect(back[2]).toBeCloseTo(rest.z, 6);
    }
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
  const uniforms = (list: WhaleInstance[], own: WhaleInstance) => {
    const anchor = createAnchor();
    anchor.setBodies(list, own, new THREE.Vector3(), false);
    return anchor.uniforms;
  };

  it('プレイヤーと、画面で大きく見える順の他のクジラを選ぶ', () => {
    const own = whaleAt(0, 0, -40);
    const far = [900, 100, 500, 60, 700].map((d, i) => whaleAt(d, 0, 0, i + 2));
    const { bodyCount, bodyPlace } = uniforms([own, ...far], own);
    expect(bodyCount.value).toBe(MAX_BODIES);
    expect(bodyPlace.value.slice(0, MAX_BODIES).map((v) => Math.hypot(v.x, v.z))).toEqual([40, 60, 100, 500]);
  });

  it('クジラを隠している間は、プレイヤーの場所を体として扱わない', () => {
    const own = whaleAt(0, 0, -40);
    const other = whaleAt(100, 0, 0, 2);
    const { bodyCount, bodyPlace } = uniforms([other], own);
    expect(bodyCount.value).toBe(1);
    expect(bodyPlace.value[0]!.x).toBe(100);
  });

  it('透けて消えかけたクジラは選ばない', () => {
    const own = whaleAt(0, 0, -40);
    const fading = whaleAt(10, 0, 0, 2);
    fading.opacity = 0.2;
    expect(uniforms([own, fading], own).bodyCount.value).toBe(1);
  });
});
