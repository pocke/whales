import { EVENING, hoursUntil, MAX_HOURS, MORNING } from '../sim/sleep';
import { formatHour } from '../sim/time';

const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export interface SleepViewActions {
  start(hours: number): void;
  cancel(): void;
}

/** 眠る長さを決める画面 */
export function createSleepView(actions: SleepViewActions) {
  const hours = element<HTMLSelectElement>('sleep-hours');
  const minutes = element<HTMLSelectElement>('sleep-minutes');
  const wakeTime = element('sleep-wake');
  const start = element<HTMLButtonElement>('sleep-start');
  let now = 0;

  const fill = (select: HTMLSelectElement, count: number) =>
    select.replaceChildren(...Array.from({ length: count }, (_, i) => new Option(String(i))));
  fill(hours, MAX_HOURS + 1);
  fill(minutes, 60);
  hours.value = '8';

  const chosen = () => Number(hours.value) + Number(minutes.value) / 60;
  const update = () => {
    minutes.disabled = Number(hours.value) === MAX_HOURS;
    if (minutes.disabled) minutes.value = '0';
    start.disabled = chosen() === 0;
    wakeTime.textContent = formatHour(now + chosen());
  };
  for (const select of [hours, minutes]) select.addEventListener('change', update);
  for (const [id, target] of [['sleep-morning', MORNING], ['sleep-evening', EVENING]] as const) {
    element(id).addEventListener('click', () => {
      const total = Math.max(1, Math.round(hoursUntil(now, target) * 60));
      hours.value = String(Math.floor(total / 60));
      minutes.value = String(total % 60);
      update();
    });
  }
  start.addEventListener('click', () => actions.start(chosen()));
  element('sleep-cancel').addEventListener('click', actions.cancel);

  return {
    /** hour は今の時刻 */
    show(hour: number) {
      now = hour;
      update();
      (start.disabled ? hours : start).focus();
    },
  };
}
