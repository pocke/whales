import { createTapHold } from './input/tapHold';
import { createAbilities, stepAbility, useAbility, type AbilityContext } from './sim/ability';
import { singOut, type Chorus } from './sim/chorus';

/** E キーと特技ボタンを、特技とザトウの歌につなぐ */
export function createAbilityControls(options: {
  context: AbilityContext;
  chorus: Chorus;
  isPlaying(): boolean;
  /** 歌声の個体を表す整数 */
  voice(): number;
}) {
  const { context, chorus, isPlaying, voice } = options;
  const abilities = createAbilities(1);
  const button = createTapHold({
    tap() {
      if (isPlaying()) useAbility(abilities, context);
    },
    hold() {
      if (isPlaying()) singOut(chorus, context.herd, context.around, voice());
    },
    holds: () => context.around.player.species === 'humpback',
  });
  addEventListener('keydown', (event) => {
    if (event.code === 'KeyE' && !event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey) button.down();
  });
  addEventListener('keyup', (event) => {
    if (event.code === 'KeyE') button.up();
  });
  addEventListener('blur', () => button.cancel());
  return {
    abilities,
    button,
    /** 泳いでいる間、毎フレーム呼ぶ */
    step(dt: number) {
      button.step(dt);
      stepAbility(abilities, context, dt);
    },
  };
}
