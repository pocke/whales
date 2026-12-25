import { COMPANIONS, restingPose, sleepWeight, type Sleep } from '../sim/sleep';
import { individualOf } from '../whale/individual';
import type { SpeciesId } from '../whale/species';
import { createInstance, type WhaleInstance } from './whale';

const lerp = (from: number, to: number, t: number) => from + (to - from) * t;

/**
 * 泳いでいる姿勢に、眠る姿勢を重ねる。list の先頭はプレイヤーで、その後ろが仲間。
 * 仲間の位置はシミュレーション (sleepCompany) が動かす。並ぶ種で数が足りない分は、眠っている間だけ現れる仲間で埋める
 */
export function createRestingWhales(sleep: Sleep) {
  const extras: { whale: WhaleInstance; slot: number }[] = [];
  let chosen: Sleep['company'] = null;

  function fill(company: NonNullable<Sleep['company']>, species: SpeciesId) {
    chosen = company;
    extras.length = 0;
    const taken = new Set(company.values());
    for (let slot = 1; slot <= COMPANIONS[species]; slot++) {
      if (!taken.has(slot)) extras.push({ whale: createInstance(individualOf(species, slot * 7919)), slot });
    }
  }

  function closeEyes(instance: WhaleInstance, weight: number) {
    (instance.extra ??= [0, 0, 0, 0])[2] = weight;
  }

  function lay(instance: WhaleInstance, player: WhaleInstance, slot: number, weight: number) {
    const { species, length } = player.individual;
    const pose = restingPose(species, slot, sleep.time);
    instance.pitch = lerp(instance.pitch, pose.pitch, weight);
    instance.roll = lerp(instance.roll, pose.roll, weight);
    instance.swimStrength = lerp(instance.swimStrength, pose.swimStrength, weight);
    instance.turnBend *= 1 - weight;
    closeEyes(instance, weight);
    // 定位置の高さには呼吸の上下が入っているので、足すのは呼吸の分だけ
    const height = slot > 0 ? restingPose(species, slot, 0).up : 0;
    const { x, y, z } = instance.position;
    // position はシミュレーションの状態そのものを指すことがあるので、書き換えずに差し替える
    instance.position = { x, y: y + (pose.up - height) * length * weight, z };
  }

  function placeExtra(whale: WhaleInstance, player: WhaleInstance, slot: number) {
    const { species, length } = player.individual;
    const pose = restingPose(species, slot, sleep.time);
    const cos = Math.cos(player.yaw);
    const sin = Math.sin(player.yaw);
    Object.assign(whale, {
      position: {
        x: player.position.x + (cos * pose.forward - sin * pose.right) * length,
        y: player.position.y + pose.up * length,
        z: player.position.z + (sin * pose.forward + cos * pose.right) * length,
      },
      yaw: player.yaw,
      pitch: pose.pitch,
      roll: pose.roll,
      swimPhase: player.swimPhase + slot,
      swimStrength: pose.swimStrength,
      turnBend: 0,
    });
  }

  /** 眠っている間は、list の後ろに仲間を足すことがある */
  return (list: WhaleInstance[], player: WhaleInstance) => {
    const { company, phase } = sleep;
    if (phase === 'awake' || !company) {
      for (const whale of list) if (whale.extra) whale.extra[2] = 0;
      return;
    }
    if (chosen !== company) fill(company, player.individual.species);
    const weight = sleepWeight(sleep);
    for (const whale of list) {
      if (whale === player) continue;
      const slot = company.get(whale.individual);
      if (slot !== undefined) lay(whale, player, slot, weight);
      // list の要素は使い回されるので、前に仲間だったクジラの目が残る
      else if (whale.extra) whale.extra[2] = 0;
    }
    for (const { whale, slot } of extras) {
      placeExtra(whale, player, slot);
      whale.opacity = weight;
      closeEyes(whale, weight);
      list.push(whale);
    }
    // 寝姿の呼吸は、仲間の位置を決めた後にプレイヤーへ足す
    lay(player, player, 0, weight);
  };
}
