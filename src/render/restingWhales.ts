import { restingPose, sleepWeight, type Sleep } from '../sim/sleep';
import type { WhaleInstance } from './whale';

const lerp = (from: number, to: number, t: number) => from + (to - from) * t;

/**
 * 泳いでいる姿勢に、眠る姿勢を重ねる。list の先頭はプレイヤーで、その後ろが仲間。
 * 仲間の位置はシミュレーション (sleepCompany) が動かす
 */
export function createRestingWhales(sleep: Sleep) {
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

  return (list: WhaleInstance[], player: WhaleInstance) => {
    const { company, phase } = sleep;
    if (phase === 'awake' || !company) {
      for (const whale of list) if (whale.extra) whale.extra[2] = 0;
      return;
    }
    const weight = sleepWeight(sleep);
    for (const whale of list) {
      if (whale === player) continue;
      const sleeper = company.get(whale.individual);
      if (sleeper) lay(whale, player, sleeper.slot, Math.min(sleeper.rest, weight));
      // list の要素は使い回されるので、前に仲間だったクジラの目が残る
      else if (whale.extra) whale.extra[2] = 0;
    }
    // 寝姿の呼吸は、仲間の位置を決めた後にプレイヤーへ足す
    lay(player, player, 0, weight);
  };
}
