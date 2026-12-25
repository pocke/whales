import { wrapAngle } from '../sim/math';
import { COMPANIONS, restingPose, sleepWeight, type Sleep } from '../sim/sleep';
import { individualOf, type Individual } from '../whale/individual';
import { createInstance, type WhaleInstance } from './whale';

/** この体長の何倍かより近くにいる同じ種の仲間も、一緒に眠る */
const NEARBY = 8;

const lerp = (from: number, to: number, t: number) => from + (to - from) * t;

interface Member {
  /** 並ぶ定位置。0 はその場で眠る */
  slot: number;
  /** 前のフレームで向きを合わせるのに回した角度 */
  turn: number | null;
}

/** 前と反対回りになる角度は、1 周足して同じ向きに回し続ける */
function turnToward(member: Member, from: number, to: number) {
  let turn = wrapAngle(to - from);
  if (member.turn !== null && Math.abs(turn - member.turn) > Math.PI) turn += Math.sign(member.turn) * 2 * Math.PI;
  return (member.turn = turn);
}

/**
 * 泳いでいる姿勢に、眠る姿勢を重ねる。list の先頭はプレイヤーで、その後ろが仲間。
 * 一緒に眠る仲間は眠り始めに決める。並ぶ種では定位置へ寄せ、足りない分は眠っている間だけ現れる仲間で埋める
 */
export function createRestingWhales(sleep: Sleep) {
  const company = new Map<Individual, Member>();
  const extras: { whale: WhaleInstance; member: Member }[] = [];
  let chosen = false;

  function choose(list: WhaleInstance[], player: WhaleInstance) {
    const { species, length } = player.individual;
    const distance = ({ position }: WhaleInstance) =>
      Math.hypot(position.x - player.position.x, position.z - player.position.z);
    const near = list
      .filter((whale) => whale !== player && whale.individual.species === species)
      .filter((whale) => distance(whale) < length * NEARBY)
      .sort((a, b) => distance(a) - distance(b));
    const slots = COMPANIONS[species];
    near.forEach((whale, i) => company.set(whale.individual, { slot: i < slots ? i + 1 : 0, turn: null }));
    for (let slot = near.length + 1; slot <= slots; slot++) {
      const whale = createInstance(individualOf(species, slot * 7919));
      extras.push({ whale, member: { slot, turn: null } });
    }
    chosen = true;
  }

  function closeEyes(instance: WhaleInstance, weight: number) {
    (instance.extra ??= [0, 0, 0, 0])[2] = weight;
  }

  function lay(instance: WhaleInstance, player: WhaleInstance, member: Member, weight: number) {
    const { species, length } = player.individual;
    const pose = restingPose(species, member.slot, sleep.time);
    instance.pitch = lerp(instance.pitch, pose.pitch, weight);
    instance.roll = lerp(instance.roll, pose.roll, weight);
    instance.swimStrength = lerp(instance.swimStrength, pose.swimStrength, weight);
    instance.turnBend *= 1 - weight;
    closeEyes(instance, weight);
    const { x, y, z } = instance.position;
    const up = pose.up * length;
    // position はシミュレーションの状態そのものを指すことがあるので、書き換えずに差し替える
    if (member.slot === 0) {
      instance.position = { x, y: y + up * weight, z };
      return;
    }
    const cos = Math.cos(player.yaw);
    const sin = Math.sin(player.yaw);
    const forward = pose.forward * length;
    const right = pose.right * length;
    instance.yaw += turnToward(member, instance.yaw, player.yaw) * weight;
    instance.position = {
      x: lerp(x, player.position.x + cos * forward - sin * right, weight),
      y: lerp(y, player.position.y + up, weight),
      z: lerp(z, player.position.z + sin * forward + cos * right, weight),
    };
  }

  /** 眠っている間は、list の後ろに仲間を足すことがある */
  return (list: WhaleInstance[], player: WhaleInstance) => {
    if (sleep.phase === 'awake') {
      company.clear();
      extras.length = 0;
      chosen = false;
      for (const whale of list) if (whale.extra) whale.extra[2] = 0;
      return;
    }
    if (!chosen) choose(list, player);
    const weight = sleepWeight(sleep);
    for (const whale of list) {
      if (whale === player) continue;
      const member = company.get(whale.individual);
      if (member) lay(whale, player, member, weight);
      // list の要素は使い回されるので、前に仲間だったクジラの目が残る
      else if (whale.extra) whale.extra[2] = 0;
    }
    for (const { whale, member } of extras) {
      Object.assign(whale, {
        position: { ...player.position },
        yaw: player.yaw,
        pitch: 0,
        roll: 0,
        swimPhase: player.swimPhase + member.slot,
        swimStrength: 1,
        turnBend: 0,
        opacity: weight,
      });
      lay(whale, player, member, 1);
      list.push(whale);
    }
    // 寝姿の呼吸は、仲間の位置を決めた後にプレイヤーへ足す
    lay(player, player, { slot: 0, turn: null }, weight);
  };
}
