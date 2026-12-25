import './ui/style.css';
import { loadLanguage, saveLanguage } from './i18n/language';
import { createInput } from './input/controller';
import { createPictureBook } from './render/pictureBook';
import { createRenderer } from './render/renderer';
import { applyCameraLook, createCamera, shiftCamera, stepCamera, zoomCamera } from './sim/camera';
import { applyLook, MAX_DT, NO_CONTROLS } from './sim/flight';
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
  requestPlay: () => void input.requestLock(),
  toTitle: () => dispatch('toTitle'),
  chooseLanguage(language) {
    saveLanguage(storage, language);
    ui.setLanguage(language);
  },
});

const input = createInput(canvas, {
  isPlaying: () => screen.name === 'playing',
  look(dYaw, dPitch, freeLook) {
    if (freeLook) applyCameraLook(camera, dYaw, dPitch);
    else applyLook(world.whale, dYaw, dPitch);
  },
  zoom: (delta) => zoomCamera(camera, delta),
  openMenu() {
    input.exitLock();
    dispatch('unlocked');
  },
  lockChanged(locked) {
    dispatch(locked ? 'locked' : 'unlocked');
  },
  lockFailed: () => dispatch('lockFailed'),
});

ui.setLanguage(loadLanguage(storage, navigator.language));
ui.show(screen);

function start() {
  const renderer = createRenderer(canvas);
  document.body.dataset.depth = renderer.depthMode;
  const view = createPictureBook(world);

  const resize = () => renderer.resize(innerWidth, innerHeight, Math.min(devicePixelRatio, 1.5));
  addEventListener('resize', resize);
  resize();

  loadWhaleMesh().then(
    (mesh) => {
      view.setWhaleMesh(mesh);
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
      const controls = screen.name === 'playing' ? input.controls() : NO_CONTROLS;
      const shift = stepWorld(world, controls, dt, seaLevel);
      if (shift) shiftCamera(camera, shift);
      const cameraInput = { freeLook: input.isFreeLook(), title: screen.name === 'title' };
      stepCamera(camera, world.whale, cameraInput, dt, seaLevel);
      ui.tick(dt);
    }
    view.update(world);
    renderer.render(view.scene, camera);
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
