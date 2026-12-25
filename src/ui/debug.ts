// ?debug で出す時刻のパネル。メニューの中に置く
import { formatHour, MAX_SPEED, parseHour, setHour, setSpeed, type Clock } from '../sim/time';

export function createDebugPanel(clock: Clock, changed: () => void) {
  const panel = document.createElement('div');
  panel.id = 'debug';
  panel.innerHTML = `
    <h3>Debug</h3>
    <p><input id="debug-slider" type="range" min="0" max="23.99" step="0.01" aria-label="hour" /></p>
    <p>
      <input id="debug-time" type="time" aria-label="time of day" />
      <label>speed <input id="debug-speed" type="number" min="0" max="${MAX_SPEED}" step="1" style="width: 5em" /></label>
      <button id="debug-stop" type="button">stop</button>
    </p>`;
  document.querySelector('#menu .panel')!.append(panel);
  const input = (id: string) => panel.querySelector<HTMLInputElement>(`#${id}`)!;
  const slider = input('debug-slider');
  const time = input('debug-time');
  const speed = input('debug-speed');
  const stop = panel.querySelector<HTMLButtonElement>('#debug-stop')!;
  slider.style.width = '100%';

  let resumeSpeed = 1;

  function sync() {
    if (document.activeElement !== slider) slider.value = String(clock.hour);
    if (document.activeElement !== time) time.value = formatHour(clock.hour);
    if (document.activeElement !== speed) speed.value = String(clock.speed);
    stop.setAttribute('aria-pressed', String(clock.speed === 0));
  }

  function jump(hour: number | null) {
    if (hour === null) return;
    setHour(clock, hour);
    sync();
    changed();
  }

  slider.addEventListener('input', () => jump(Number(slider.value)));
  time.addEventListener('input', () => jump(parseHour(time.value)));
  speed.addEventListener('input', () => {
    if (speed.value !== '') setSpeed(clock, Number(speed.value));
    sync();
  });
  // 入力中は書き換えず、欄を離れたときに実際の値に戻す
  speed.addEventListener('change', () => (speed.value = String(clock.speed)));
  stop.addEventListener('click', () => {
    if (clock.speed !== 0) resumeSpeed = clock.speed;
    clock.speed = clock.speed === 0 ? resumeSpeed : 0;
    sync();
  });
  sync();
  return { sync };
}
