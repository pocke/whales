/** これより長く押すと長押し (秒) */
export const HOLD_SECONDS = 0.6;

export interface TapHoldActions {
  tap(): void;
  hold(): void;
  /** 今、長押しに意味があるか。無ければ押した瞬間に tap する */
  holds(): boolean;
}

export function createTapHold(actions: TapHoldActions) {
  let held: number | null = null;
  return {
    down() {
      if (actions.holds()) held = 0;
      else actions.tap();
    },
    up() {
      if (held !== null) actions.tap();
      held = null;
    },
    cancel() {
      held = null;
    },
    /** 毎フレーム呼ぶ */
    step(dt: number) {
      if (held === null) return;
      if (!actions.holds()) {
        held = null;
        return;
      }
      held += dt;
      if (held < HOLD_SECONDS) return;
      held = null;
      actions.hold();
    },
  };
}
