// ?debug で出す時刻と天気のパネル。メニューの中に置く
import { forwardVector } from '../sim/flight';
import { summonAurora, summonShootingStar } from '../sim/nightSky';
import { formatHour, MAX_SPEED, parseHour, setHour, setSpeed } from '../sim/time';
import { WEATHER_KINDS, type WeatherMode } from '../sim/weather';
import { refreshWeather, type World } from '../sim/world';

export function createDebugPanel(world: World, changed: () => void) {
  const { clock } = world;
  const panel = document.createElement('div');
  panel.id = 'debug';
  panel.innerHTML = `
    <h3>Debug</h3>
    <p><input id="debug-slider" type="range" min="0" max="23.99" step="0.01" aria-label="hour" /></p>
    <p>
      <input id="debug-time" type="time" aria-label="time of day" />
      <label>speed <input id="debug-speed" type="number" min="0" max="${MAX_SPEED}" step="1" style="width: 5em" /></label>
      <button id="debug-stop" type="button">stop</button>
    </p>
    <p>
      <label>weather <select id="debug-weather">${['', 'auto', ...WEATHER_KINDS].map((kind) => `<option value="${kind}">${kind || 'setting'}</option>`).join('')}</select></label>
      <button id="debug-aurora" type="button">aurora</button>
      <button id="debug-meteor" type="button">meteor</button>
    </p>`;
  document.querySelector('#menu .panel')!.append(panel);
  const input = (id: string) => panel.querySelector<HTMLInputElement>(`#${id}`)!;
  const slider = input('debug-slider');
  const time = input('debug-time');
  const speed = input('debug-speed');
  const stop = panel.querySelector<HTMLButtonElement>('#debug-stop')!;
  slider.style.width = '100%';

  let resumeSpeed = 1;
  const weather = panel.querySelector<HTMLSelectElement>('#debug-weather')!;
  weather.addEventListener('change', () => {
    world.weather.override = (weather.value || null) as WeatherMode | null;
    refreshWeather(world);
    changed();
  });
  // 呼んだものは、泳ぎに戻ると現れる
  panel.querySelector('#debug-aurora')!.addEventListener('click', () => {
    summonAurora(world.sky, forwardVector(world.whale.yaw, 0), 1);
  });
  panel.querySelector('#debug-meteor')!.addEventListener('click', () => {
    const ahead = forwardVector(world.whale.yaw, 0.5);
    summonShootingStar(world.sky, ahead);
  });

  function sync() {
    weather.value = world.weather.override ?? '';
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
