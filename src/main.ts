import './ui/style.css';
import { createAudio } from './audio/audio';
import { loadLanguage, saveLanguage } from './i18n/language';
import { createDesktopInput } from './input/desktop';
import { watchInputMode } from './input/mode';
import { createTouchInput, mergeInputs } from './input/touch';
import { createPictureBook } from './render/pictureBook';
import { createRenderer } from './render/renderer';
import { createCamera, stepCamera } from './sim/camera';
import { MAX_DT } from './sim/flight';
import { applyPlayerInput, IDLE_INPUT } from './sim/input';
import { createWorld, stepWorld } from './sim/world';
import { INITIAL_SCREEN, nextScreen, type ScreenEvent } from './ui/screen';
import { createUi } from './ui/ui';
import { individualOf } from './whale/individual';
import { createWhaleMeshes } from './whale/loadMesh';
import { DEFAULT_SPECIES, isSpeciesId } from './whale/species';

// TODO: 地形を作ったら、地形の高さを返す関数に差し替える
const seaLevel = () => 0;

const canvas = document.getElementById('view') as HTMLCanvasElement;
const storage = () => window.localStorage;
const world = createWorld();
// TODO: 種の選択画面ができたら、そこで選んだ値に置き換える
const query = new URLSearchParams(location.search);
const requested = query.get('species');
const player = individualOf(isSpeciesId(requested) ? requested : DEFAULT_SPECIES, Number(query.get('seed') ?? 1));
const camera = createCamera(world.whale);
if (query.has('debug')) Object.assign(window, { whales: { world, camera } });
let screen = INITIAL_SCREEN;
const audio = createAudio();

const mode = watchInputMode(matchMedia('(pointer: coarse)').matches, (next) => {
  ui.setInputMode(next);
  // Pointer Lock 中は指を動かしても clientX が変わらない
  if (next === 'touch') input.exitLock();
});
const touch = createTouchInput(canvas, { isPlaying: () => screen.name === 'playing' });

const dispatch = (event: ScreenEvent) => {
  screen = nextScreen(screen, event);
  if (screen.name !== 'playing') {
    input.releaseAll();
    touch.releaseAll();
  }
  audio.setMuffled(screen.name === 'menu');
  ui.show(screen);
};

const ui = createUi({
  requestPlay() {
    audio.unlock();
    if (screen.pending) return;
    dispatch('request');
    // タッチの端末でロックを要求すると、拒否されてメニューに戻ることがある
    if (input.canLockPointer && mode.current !== 'touch') void input.requestLock();
    else dispatch('granted');
  },
  playUnlocked() {
    audio.unlock();
    dispatch('request');
    dispatch('granted');
  },
  openMenu,
  isPointerLocked: () => document.pointerLockElement === canvas,
  toTitle: () => dispatch('toTitle'),
  chooseLanguage(language) {
    saveLanguage(storage, language);
    ui.setLanguage(language);
  },
  bindHold: touch.hold,
});

const input = createDesktopInput(canvas, {
  isPlaying: () => screen.name === 'playing',
  openMenu,
  lockChanged(locked) {
    if (!locked) {
      if (mode.current !== 'touch') dispatch('paused');
    }
    else if (screen.pending) dispatch('granted');
    else input.exitLock();
  },
  lockFailed: () => dispatch('refused'),
});

function openMenu() {
  input.exitLock();
  dispatch('paused');
}

ui.setLanguage(loadLanguage(storage, navigator.language));
ui.setInputMode(mode.current);
ui.show(screen);

function start() {
  const renderer = createRenderer(canvas);
  document.body.dataset.depth = renderer.depthMode;
  const meshes = createWhaleMeshes();
  const view = createPictureBook(world, player, meshes);

  // メニュー中は世界が止まっているので、画面が変わるときだけ描き直す
  let needsRender = true;
  const resize = () => {
    renderer.resize(innerWidth, innerHeight, Math.min(devicePixelRatio, 1.5));
    needsRender = true;
  };
  canvas.addEventListener('webglcontextrestored', () => (needsRender = true));
  addEventListener('resize', resize);
  resize();

  meshes.onLoad(() => (needsRender = true));
  meshes.load(player.species, player.variant, 'near').then(
    ({ milliseconds }) => {
      document.body.dataset.meshMilliseconds = String(Math.round(milliseconds));
      ui.ready();
    },
    (error: unknown) => {
      console.error(error);
      ui.fail('meshError');
    },
  );

  let last = performance.now();
  const frame = (now: number) => {
    const dt = Math.min(Math.max(0, now - last) / 1000, MAX_DT);
    last = now;
    if (screen.name !== 'menu') {
      const played = screen.name === 'playing' ? mergeInputs(input.read(), touch.read()) : IDLE_INPUT;
      applyPlayerInput(world.whale, camera, played);
      stepWorld(world, played, dt, seaLevel);
      const cameraInput = { freeLook: played.lookingAround, title: screen.name === 'title' };
      stepCamera(camera, world.whale, cameraInput, dt, seaLevel);
      ui.tick(dt);
      needsRender = true;
    }
    const { whale, origin } = world;
    const { x, y, z } = camera.position;
    audio.update({
      speed: whale.speed,
      altitude: whale.position.y - seaLevel(),
      // TODO: 雲と時刻を作ったら、雲の中の濃さと世界の時刻を渡す
      cloud: 0,
      underwater: false,
      hour: 12,
      listener: { position: { x: x + origin.x, y, z: z + origin.z }, yaw: camera.yaw + camera.lookYaw },
    });
    if (needsRender) {
      view.update(world, camera.position);
      renderer.render(view.scene, camera);
      needsRender = false;
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

try {
  start();
} catch (error) {
  console.error(error);
  ui.fail('webglError');
}
