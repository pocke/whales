import './ui/style.css';
import { loadLanguage, saveLanguage } from './i18n/language';
import { createDesktopInput } from './input/desktop';
import { createPictureBook } from './render/pictureBook';
import { createRenderer } from './render/renderer';
import { createCamera, stepCamera } from './sim/camera';
import { MAX_DT } from './sim/flight';
import { applyPlayerInput, IDLE_INPUT } from './sim/input';
import { createWorld, stepWorld } from './sim/world';
import { INITIAL_SCREEN, nextScreen, type ScreenEvent } from './ui/screen';
import { createUi } from './ui/ui';
import { loadWhaleMesh } from './whale/loadMesh';

// TODO: 地形を作ったら、地形の高さを返す関数に差し替える
const seaLevel = () => 0;

const canvas = document.getElementById('view') as HTMLCanvasElement;
const storage = () => window.localStorage;
const world = createWorld();
const camera = createCamera(world.whale);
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
  const view = createPictureBook(world);

  // メニュー中は世界が止まっているので、画面が変わるときだけ描き直す
  let needsRender = true;
  const resize = () => {
    renderer.resize(innerWidth, innerHeight, Math.min(devicePixelRatio, 1.5));
    needsRender = true;
  };
  canvas.addEventListener('webglcontextrestored', () => (needsRender = true));
  addEventListener('resize', resize);
  resize();

  loadWhaleMesh().then(
    (mesh) => {
      view.setWhaleMesh(mesh);
      needsRender = true;
      document.body.dataset.meshMilliseconds = String(Math.round(mesh.milliseconds));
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
      ui.tick(dt);
      needsRender = true;
    }
    if (needsRender) {
      view.update(world);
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
