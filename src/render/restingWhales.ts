import type { World } from '../sim/world';
import { COMPANIONS, restingPose, sleepWeight, type Sleep } from '../sim/sleep';
import { individualOf, type Individual } from '../whale/individual';
import { createInstance, type WhaleInstance } from './whale';

/** この距離にいる同じ種の仲間も、一緒に眠る */
const NEARBY = 400;

const lerp = (from: number, to: number, t: number) => from + (to - from) * t;
/** 近い向きへ回して混ぜる */
const lerpAngle = (from: number, to: number, t: number) =>
  from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * t;

/**
 * 泳いでいる姿勢に、眠る姿勢を重ねる。list の先頭はプレイヤーで、その後ろが仲間。
 * 並ぶ種では近くの仲間を定位置へ寄せ、足りない分は眠っている間だけ現れる仲間で埋める
 */
export function createRestingWhales(sleep: Sleep) {
  const extras: WhaleInstance[] = [];
  let extrasOf: Individual | null = null;
  /** 定位置に並ぶ仲間。眠りの途中で近さの順が入れ替わっても、並び直さない */
  const lineUp: Individual[] = [];

  function lay(instance: WhaleInstance, player: WhaleInstance, slot: number, weight: number, place: boolean) {
    const { species, length } = player.individual;
    const pose = restingPose(species, slot, sleep.time);
    instance.pitch = lerp(instance.pitch, pose.pitch, weight);
    instance.roll = lerpAngle(instance.roll, pose.roll, weight);
    instance.swimStrength = lerp(instance.swimStrength, pose.swimStrength, weight);
    instance.swimPhase += sleep.time * pose.swimStrength * 2 * weight;
    instance.turnBend *= 1 - weight;
    const eyes = (instance.extra ??= [0, 0, 0, 0]);
    eyes[2] = weight;
    const { x, y, z } = instance.position;
    const up = pose.up * length;
    if (!place) {
      // position はシミュレーションの状態そのものを指すことがあるので、書き換えずに差し替える
      instance.position = { x, y: y + up * weight, z };
      return;
    }
    const cos = Math.cos(player.yaw);
    const sin = Math.sin(player.yaw);
    const forward = pose.forward * length;
    const right = pose.right * length;
    instance.yaw = lerpAngle(instance.yaw, player.yaw, weight);
    instance.position = {
      x: lerp(x, player.position.x + cos * forward - sin * right, weight),
      y: lerp(y, player.position.y + up, weight),
      z: lerp(z, player.position.z + sin * forward + cos * right, weight),
    };
  }

  /** 眠っている間は、list の後ろに仲間を足すことがある */
  return (list: WhaleInstance[], player: WhaleInstance, world: World) => {
    if (sleep.phase === 'awake') {
      // 起きた後に目を閉じたままにしない
      lineUp.length = 0;
      if (player.extra) player.extra[2] = 0;
      for (const whale of list) if (whale.extra) whale.extra[2] = 0;
      return;
    }
    const weight = sleepWeight(sleep);
    const { species } = player.individual;
    const distance = (whale: WhaleInstance) =>
      Math.hypot(whale.position.x - world.whale.position.x, whale.position.z - world.whale.position.z);
    const company = list
      .filter((whale) => whale !== player && whale.individual.species === species && distance(whale) < NEARBY)
      .sort((a, b) => distance(a) - distance(b));
    const slots = COMPANIONS[species];
    for (const whale of company) {
      if (lineUp.length < slots && !lineUp.includes(whale.individual)) lineUp.push(whale.individual);
      const slot = lineUp.indexOf(whale.individual) + 1;
      lay(whale, player, slot, weight, slot > 0);
    }
    const taken = new Set(company.map((whale) => lineUp.indexOf(whale.individual) + 1));
    if (extrasOf !== player.individual) {
      extrasOf = player.individual;
      extras.length = 0;
    }
    for (let slot = 1; slot <= slots; slot++) {
      if (taken.has(slot)) continue;
      const extra = (extras[slot - 1] ??= createInstance(individualOf(species, slot * 7919)));
      Object.assign(extra, {
        position: { ...player.position },
        yaw: player.yaw,
        pitch: 0,
        roll: 0,
        swimPhase: slot,
        swimStrength: 1,
        turnBend: 0,
        opacity: weight,
      });
      lay(extra, player, slot, 1, true);
      list.push(extra);
    }
    // 寝姿の呼吸は、並ぶ基準の位置を決めた後にプレイヤーへ足す
    lay(player, player, 0, weight, false);
  };
}
