import { setSpeed, type Clock } from '../sim/time';

interface Store {
  subscribe(listener: (values: { timeSpeed: string }, changed?: string) => void): void;
}

/** given は URL で指定した速さ。あれば、設定で選び直すまではそのままにする */
export function bindTimeSpeed(settings: Store, clock: Clock, given: number | null): void {
  settings.subscribe((values, changed) => {
    if (changed === 'timeSpeed' || (changed === undefined && given === null)) setSpeed(clock, Number(values.timeSpeed));
  });
}
