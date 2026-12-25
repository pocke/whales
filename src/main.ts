import './ui/style.css';
import { loadLanguage, saveLanguage } from './i18n/language';
import { createDesktopInput } from './input/desktop';
import { createPictureBook } from './render/pictureBook';
import { createRenderer } from './render/renderer';
import { cameraScaleFor, createCamera, stepCamera } from './sim/camera';
import { MAX_DT } from './sim/flight';
import { createHerd, createSurroundings, observe, stepHerd } from './sim/herd';
import { applyPlayerInput, IDLE_INPUT } from './sim/input';
import { createWorld, stepWorld } from './sim/world';
import { INITIAL_SCREEN, nextScreen, type ScreenEvent } from './ui/screen';
import { createUi } from './ui/ui';
import { individualOf } from './whale/individual';
import { createWhaleMeshes } from './whale/loadMesh';
import { DEFAULT_SPECIES, isSpeciesId, SPECIES } from './whale/species';

// TODO: 地形を作ったら、地形の高さを返す関数に差し替える
const seaLevel = () => 0;

const canvas = document.getElementById('view') as HTMLCanvasElement;
const storage = () => window.localStorage;
const world = createWorld();
// TODO: 種の選択画面ができたら、そこで選んだ値に置き換える
const query = new URLSearchParams(location.search);
const requested = query.get('species');
const player = individualOf(isSpeciesId(requested) ? requested : DEFAULT_SPECIES, Number(query.get('seed') ?? 1));
const camera = createCamera(world.whale, cameraScaleFor(SPECIES[player.species].length));
const herd = createHerd(Number(query.get('herd') ?? Date.now()));
const surroundings = createSurroundings(player.length);
let screen = INITIAL_SCREEN;

const dispatch = (event: ScreenEvent) => {
  screen = nextScreen(screen, event);
  if (screen.name !== 'playing') input.releaseAll();
  ui.show(screen);
};

const ui = createUi({
  requestPlay() {
    if (screen.pending) return;
    dispatch('request');
    if (input.canLockPointer) void input.requestLock();
    else dispatch('granted');
  },
  playUnlocked() {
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
});

const input = createDesktopInput(canvas, {
  isPlaying: () => screen.name === 'playing',
  openMenu,
  lockChanged(locked) {
    if (!locked) dispatch('paused');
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
  view.preload();
  // 予熱に失敗しても、最初に描くときにコンパイルされるので遊べる
  const warmed = renderer.warmUp(view.warmUpTargets()).catch((error: unknown) => console.error(error));
  Promise.all([meshes.load(player.species, player.variant, 'near'), warmed]).then(
    ([{ milliseconds }]) => {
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
      const played = screen.name === 'playing' ? input.read() : IDLE_INPUT;
      applyPlayerInput(world.whale, camera, played);
      stepWorld(world, played, dt, seaLevel);
      const cameraInput = { freeLook: played.lookingAround, title: screen.name === 'title' };
      stepCamera(camera, world.whale, cameraInput, dt, seaLevel);
      observe(surroundings, world, camera);
      stepHerd(herd, surroundings, dt, seaLevel);
      ui.tick(dt);
      needsRender = true;
    }
    if (needsRender) {
      view.update(world, herd, renderer.aim(camera));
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
