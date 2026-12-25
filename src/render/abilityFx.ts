import type { Abilities } from '../sim/ability';
import { poseAt } from '../sim/gesture';
import type { World } from '../sim/world';
import type { Lighting } from './material';
import { createMotes } from './motes';
import type { StyleId } from './style';
import type { WhaleInstance } from './whale';

/** 特技と仕草の見せ方。粒を描き、音の波を全部の材質に伝え、体の姿勢を上書きする */
export function createAbilityFx(lighting: Lighting, style: StyleId, abilities: Abilities) {
  const motes = createMotes(lighting, style);
  const pose = { yaw: 0, pitch: 0, roll: 0, right: 0, up: 0 };
  return {
    object: motes.object,
    warmUpTarget: motes.warmUpTarget,
    dispose: motes.dispose,
    /** body の仕草を instance に足す。body はプレイヤーなら PLAYER_BODY */
    pose(body: object, instance: WhaleInstance, time: number) {
      const { yaw, pitch, roll, right, up } = poseAt(abilities.gestures, body, time, pose);
      if (!yaw && !pitch && !roll && !right && !up) return;
      const { x, y, z } = instance.position;
      // position はシミュレーションの状態そのものを指すことがあるので、書き換えずに差し替える
      instance.position = { x: x - Math.sin(instance.yaw) * right, y: y + up, z: z + Math.cos(instance.yaw) * right };
      instance.yaw += yaw;
      instance.pitch += pitch;
      instance.roll += roll;
    },
    update(player: WhaleInstance, time: number, { origin }: World) {
      const extra = (player.extra ??= [0, 0, 0, 0]);
      extra[0] = abilities.mouth;
      extra[1] = abilities.glow;
      const { echo } = abilities;
      lighting.echoWave.value.set(echo.origin.x - origin.x, echo.origin.y, echo.origin.z - origin.z, echo.radius);
      lighting.echoAim.value.set(echo.direction.x, echo.direction.y, echo.direction.z, echo.strength);
      motes.draw(abilities.motes, time, origin);
    },
  };
}
