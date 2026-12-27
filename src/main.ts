import './ui/style.css';
import type * as THREE from 'three';
import { createAbilityControls } from './abilityControls';
import { swimSound } from './audio/ambience';
import { createAudio } from './audio/audio';
import { createRelay } from './audio/relay';
import { loadLanguage, saveLanguage } from './i18n/language';
import { createDesktopInput } from './input/desktop';
import { capturePixelRatio } from './photo/capture';
import { createPhotoMode } from './photo/photoMode';
import { bindTimeSpeed } from './settings/timeSpeed';
import { watchInputMode } from './input/mode';
import { createTouchInput, mergeInputs } from './input/touch';
import { cloudBaker } from './render/cloudBaker';
import { createPictureBook } from './render/pictureBook';
import { callOut, createChorus, hush, muteChorus, passSong, stepChorus } from './sim/chorus';
import { dashWidening, verticalFov } from './render/fov';
import { createRenderer } from './render/renderer';
import { STYLES, type StyleId } from './render/style';
import { createStyleStage } from './render/styleStage';
import { createTerrainSource } from './render/terrainSource';
import { cameraScaleFor, createCamera, stepCamera } from './sim/camera';
import { bodyPitch, forwardVector, MAX_DT, MAX_SPEED } from './sim/flight';
import { createKick, kickSurge } from './sim/kick';
import { createDrawPace, frameTimes } from './sim/pace';
import { createHerd, createSurroundings, observe, stepHerd } from './sim/herd';
import { createQualityControl } from './settings/quality';
import { createSettings } from './settings/settings';
import { applyPlayerInput, IDLE_INPUT, tuneInput } from './sim/input';
import { summonAurora, summonShootingStar } from './sim/nightSky';
import { decodeScene, keptUrl, PARAM } from './share/scene';
import { sceneOf, sceneStart } from './share/sceneWorld';
import { loadWorld } from './share/worldSeed';
import { createTerrain, SEA_LEVEL } from './sim/terrain';
import { overrideStart, placeAt } from './sim/terrainStart';
import { createStartControl, relocate } from './sim/startPlace';
import { chooseSwimmer, createSwap, openHeading, stepSwap } from './sim/swap';
import { setHour } from './sim/time';
import { gatherSleepers } from './sim/sleepCompany';
import { lowPolyGround } from './sim/lowPolyGround';
import { isDrawn } from './sim/rift';
import { cameraFloorAt } from './sim/water';
import { createWildlife, stepWildlife } from './sim/wildlife';
import { createWaterStage, stepWaterStage } from './sim/waterStage';
import { waveHeight } from './sim/terrainWaves';
import { chooseWeather, rainAt } from './sim/weather';
import { applyWeatherOptions, cloudDensityAt, createWorld, stepWorld, stepSkies, wakeHerd } from './sim/world';
import { createAutoCruise } from './ui/autoCruise';
import { createBedtime } from './ui/bedtime';
import { sideHalfTan } from './ui/framing';
import { createSharing } from './ui/sharing';
import { loadStyle, saveStyle, styleOfKey } from './styleChoice';
import { createDebugPanel } from './ui/debug';
import { loadDrawInterval, loadPrewarm, loadShaderCheck, parseOptions } from './ui/debugOptions';
import { INITIAL_SCREEN, isMuffled, nextScreen, type ScreenEvent } from './ui/screen';
import { createUi } from './ui/ui';
import { createSelector, loadChoice, pickOwn, saveChoice, type Choice } from './whale/choice';
import { individualOf, type Individual } from './whale/individual';
import { createWhaleMeshes } from './whale/loadMesh';
import { SPECIES } from './whale/species';

const query = new URLSearchParams(location.search);
const canvas = document.getElementById('view') as HTMLCanvasElement;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const storage = () => window.localStorage;
const shared = decodeScene(query.get(PARAM));
const terrainSeed = loadWorld(storage, query, shared?.world ?? null);
const terrain = createTerrain(terrainSeed);
const options = parseOptions(location.search);
const drawInterval = loadDrawInterval(storage);
const prewarms = loadPrewarm(storage, drawInterval);
// デバッグ中は、天気と夜の並びを毎回同じにする
const world = createWorld(Number(query.get('sky') ?? (options.debug ? 0 : Date.now())));
const style = shared?.style ?? loadStyle(storage, query.get('style'));
let shownStyle = style;
function leaveSharedView() {
  if (shared) history.replaceState(null, '', keptUrl(location.href, terrainSeed));
}
let stage: ReturnType<typeof createStyleStage> | undefined;
/** 画面テストが、待っている間の輪の様子を読む */
function showWaitingState(shown: { style: StyleId; progress: number } | null) {
  const value = shown ? `${shown.style} ${shown.progress.toFixed(2)}` : undefined;
  if (value === document.body.dataset.waiting) return;
  if (value) document.body.dataset.waiting = value;
  else delete document.body.dataset.waiting;
}
function requestStyle(next: StyleId) {
  // 眠る長さを数字キーで選べるように、眠る画面でも切り替えない
  if (!stage || screen.name === 'bed' || screen.name === 'sleeping') return;
  stage.requestStyle(next);
  if (next !== shownStyle) leaveSharedView();
  shownStyle = next;
  ui.showPreparing(stage.rift.phase === 'preparing');
  saveStyle(storage, next);
  ui.showStyle(next);
}
addEventListener('keydown', (event) => {
  const next = styleOfKey(event.code);
  if (next && !event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey) requestStyle(next);
});
let choice = shared ? { species: shared.species, seed: shared.seed } : loadChoice(storage, query);
/** 送り主の個体を借りている間の、自分の個体のシード */
let ownSeed = shared ? loadChoice(storage, query).seed : null;
let player = individualOf(choice.species, choice.seed);
const floor = (x: number, z: number) => Math.max(SEA_LEVEL, terrain.height(x, z));
const starting = createStartControl(storage, terrain);
placeAt(world, shared ? sceneStart(shared, terrain) : overrideStart(starting.start(), options, floor));
/** カメラは原点からの相対座標で床を調べる */
const cameraFloor = (x: number, z: number) => cameraFloorAt(terrain.height(x + world.origin.x, z + world.origin.z), world.whale.position.y);
/** 泳ぐ床。海の上では海底まで潜れる */
const seabed = (x: number, z: number) => terrain.height(x, z);
// ローポリの陸は、面が本当の地面より高く描かれる
const photoFloor = (x: number, z: number) => {
  const absoluteX = x + world.origin.x;
  const absoluteZ = z + world.origin.z;
  const ground = terrain.height(absoluteX, absoluteZ);
  const drawn = stage && isDrawn(stage.rift, 'lowPoly') ? Math.max(ground, lowPolyGround(seabed, absoluteX, absoluteZ)) : ground;
  return cameraFloorAt(drawn, world.whale.position.y);
};
const water = createWaterStage(seabed);
const wildlife = createWildlife(Number(query.get('herd') ?? Date.now()));
if (options.hour !== null) setHour(world.clock, options.hour);
if (shared) setHour(world.clock, shared.hour);
if (options.speed !== null) world.clock.speed = options.speed;
if (options.pitch !== null) world.whale.pitch = world.whale.targetPitch = options.pitch;
applyWeatherOptions(world, options);
const camera = createCamera(world.whale, cameraScaleFor(SPECIES[player.species].length));
const herd = createHerd(Number(query.get('herd') ?? Date.now()));
const surroundings = createSurroundings(player.length, player.species);
const chorus = createChorus(Number(query.get('herd') ?? Date.now()));
const ability = createAbilityControls({
  context: {
    world,
    herd,
    around: surroundings,
    sky: {
      summonAurora: (toward, strength) => summonAurora(world.sky, toward, strength),
      summonShootingStar: () => summonShootingStar(world.sky),
    },
    get tusk() {
      return player.tusk;
    },
  },
  chorus,
  isPlaying: () => screen.name === 'playing',
  voice: () => choice.seed,
});
if (query.has('debug')) Object.assign(window, { whales: { world, camera, herd, chorus, wildlife, abilities: ability.abilities, requestStyle, styles: STYLES, swimmers: () => preview.swap.members.length } });
const meshes = createWhaleMeshes();
/** 初めて描くクジラで止まらないように済ませておく準備 */
let warmed: Promise<unknown> = Promise.resolve();
// メニューや設定の画面では世界が止まっているので、何かが変わったときだけ描き直す
let needsRender = true;
/** 選択画面でクジラの周りを回るカメラと、出入りするクジラ。プレイ中のカメラは動かさずに残す */
let preview = { yaw: 0, camera, swap: createSwap(player, { lookYaw: 0, swimPhase: 0 }) };
/** 泳いでいてメニューを開いた時刻。Esc の判定に使う */
let menuOpened = 0;
/** 続けて押した 2 回目とみなす間隔 (ミリ秒) */
const DOUBLE_PRESS = 300;
let screenShown = 0;
let lastPress = { time: 0 };
/** 外を押して前の画面に戻った押下 */
let leftByOutside: typeof lastPress | null = null;
let terrainReady = false;
/** 固定せずに泳ぐことを選んでいる間は、クリックでポインタを固定しない */
let playingUnlocked = false;
let screen = INITIAL_SCREEN;
const audio = createAudio();
const relayVoices = createRelay(audio);

function call() {
  if (screen.name === 'playing') callOut(chorus, herd, surroundings, choice.seed);
}
addEventListener('keydown', (event) => {
  if (event.code === 'KeyF' && !event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey) call();
});

const mode = watchInputMode(matchMedia('(pointer: coarse)').matches, (next) => {
  ui.setInputMode(next);
  // Pointer Lock 中は指を動かしても clientX が変わらない
  if (next === 'touch') input.exitLock();
});
const touch = createTouchInput(canvas, { isPlaying: () => screen.name === 'playing' });
let debugPanel: ReturnType<typeof createDebugPanel> | undefined;
const cruise = createAutoCruise(world, camera, floor, seabed, options.at !== null || options.yaw !== null || options.pitch !== null, {
  isPlaying: () => screen.name === 'playing',
  discardInput: () => {
    input.releaseAll();
    touch.releaseAll();
  },
});
/** 撮影は、描画の準備ができた start() の中で組み立てる */
let capture: (scale: number) => Promise<{ blob: Blob; width: number; height: number }>;
const photo = createPhotoMode(canvas, {
  open: () => openPhoto(),
  close: () => closePhoto(),
  changed: () => (needsRender = true),
  capture: (scale) => capture(scale),
});

const bedtime = createBedtime(world, camera, seabed, cameraFloor, {
  screen: () => screen.name,
  dispatch: (event) => dispatch(event),
  release: () => input.exitLock(),
});

function openPhoto() {
  if (screen.name !== 'playing') return;
  input.exitLock();
  dispatch('openPhoto');
}

function closePhoto() {
  dispatch('back');
  if (mode.current !== 'touch' && !playingUnlocked && input.canLockPointer) void input.requestLock();
}

function showCurrentPlace() {
  starting.visit(world.whale.position.y < SEA_LEVEL ? 'sea' : 'sky');
  ui.showStartPlace(starting.place);
}

/** 群れの時間が止まる画面に移った時刻 (ミリ秒) */
let pausedAt: number | null = null;

const dispatch = (event: ScreenEvent) => {
  const previous = screen.name;
  screen = nextScreen(screen, event);
  if (screen.name !== 'playing' && screen.name !== 'sleeping') pausedAt ??= performance.now();
  else if (pausedAt !== null) {
    passSong(chorus, (performance.now() - pausedAt) / 1000);
    pausedAt = null;
  }
  if (screen.name === 'menu' && previous === 'playing') menuOpened = performance.now();
  if (screen.name !== previous) screenShown = performance.now();
  if (screen.name === 'select') {
    const { position, yaw } = world.whale;
    const { yaw: facing, side } = openHeading(yaw, position.y, (angle, along) =>
      seabed(position.x + world.origin.x + Math.cos(angle) * along, position.z + world.origin.z + Math.sin(angle) * along));
    preview = { yaw: facing, camera: createCamera({ ...world.whale, yaw: facing }, camera.scale), swap: createSwap(player, { lookYaw: side > 0 ? 2.3 : -2.3, swimPhase: world.whale.swimPhase, calm: reducedMotion.matches, seaward: side }) };
    preview.camera.lookYaw = preview.swap.lookYaw;
  }
  if (event === 'toTitle' || (screen.name === 'select' && screen.from === 'menu')) showCurrentPlace();
  if (previous === 'select' && screen.name !== 'select') starting.settle();
  if (screen.name === 'photo' && previous !== 'photo') photo.enter(camera, world.clock, world.whale, player.length);
  if (previous === 'photo' && screen.name !== 'photo') photo.exit();
  needsRender = true;
  if (screen.name !== 'playing') {
    input.releaseAll();
    touch.releaseAll();
    ability.button.cancel();
  }
  audio.setMuffled(isMuffled(screen));
  ui.show(screen);
  debugPanel?.sync();
};

const settings = createSettings(storage);
const quality = createQualityControl(storage);
quality.style(style);
settings.subscribe((values) => {
  chooseWeather(world.weather, values.weather);
  audio.setVolumes(values);
  audio.setMuted(values.muted);
  muteChorus(chorus, values.muted);
});
bindTimeSpeed(settings, world.clock, options.speed);

createSharing(storage, () => sceneOf(world, terrainSeed, shownStyle, choice));

/** 共有された景色は、泳ぎ始めるまでそのままにする */
let held = shared !== null;

const chooseWhale = (picked: Choice) => {
  const next = pickOwn(picked, choice, ownSeed);
  if (!next) return;
  ownSeed = null;
  if (next.species !== choice.species || next.seed !== choice.seed) {
    leaveSharedView();
    relayVoices.silence(surroundings.player);
    hush(chorus);
  }
  choice = next;
  saveChoice(storage, choice);
  const individual = individualOf(choice.species, choice.seed);
  ui.showChoice(choice, individual);
  selector.choose(individual);
};

// 捕まえないと、Esc でメニューを閉じた同じキー入力で desktop.ts がメニューを開き直す
addEventListener(
  'keydown',
  (event) => {
    if (event.code !== 'Escape' || screen.name === 'playing' || screen.name === 'title') return;
    event.stopPropagation();
    event.preventDefault();
    if (screen.name === 'sleeping') return bedtime.interrupt();
    // Pointer Lock を解除する Esc がメニューを開いた直後に届くブラウザがあっても、閉じないようにする
    if (event.repeat || (screen.name === 'menu' && performance.now() - menuOpened < 300)) return;
    dispatch('back');
  },
  true,
);

// Esc はロックを要求できる操作に数えられないので、固定せずに戻った後はクリックで固定する
canvas.addEventListener('pointerdown', (event) => {
  if (event.pointerType !== 'mouse' || event.button !== 0 || screen.name !== 'playing' || playingUnlocked) return;
  if (input.canLockPointer && !document.pointerLockElement) void input.requestLock();
});

const ui = createUi({
  requestPlay,
  pressOutside,
  playUnlocked() {
    audio.unlock();
    playingUnlocked = true;
    dispatch('request');
    dispatch('granted');
  },
  openMenu,
  call,
  ability: ability.button,
  isPointerLocked: () => document.pointerLockElement === canvas,
  toTitle: () => dispatch('toTitle'),
  chooseLanguage(language) {
    saveLanguage(storage, language);
    ui.setLanguage(language);
  },
  bindHold: touch.hold,
  openSelect: () => dispatch('openSelect'),
  openSettings: () => {
    ui.showSetting('timeSpeed', String(world.clock.speed));
    dispatch('openSettings');
  },
  openPhoto,
  toggleAuto: cruise.toggle,
  openSleep: bedtime.open,
  back: () => dispatch('back'),
  chooseWhale,
  chooseStartPlace(place) {
    if (screen.name === 'title') showCurrentPlace();
    if (place !== starting.place) {
      leaveSharedView();
      held = false;
    }
    starting.choose(place);
    ui.showStartPlace(place);
    if (screen.name === 'title') starting.settle();
  },
  switchStyle: requestStyle,
  considerStyle: (next) => stage?.prefer(next),
  chooseStyle(next) {
    requestStyle(next);
    requestPlay();
  },
  settings,
});

const input = createDesktopInput(canvas, {
  isPlaying: () => screen.name === 'playing',
  openMenu,
  lockChanged(locked, released) {
    if (!locked) {
      // 自分で解除した通知は、写真をすぐ閉じた後に届くとメニューを開いてしまう
      if (!released && mode.current !== 'touch') dispatch('paused');
    }
    else {
      if (screen.pending) dispatch('granted');
      // 成立を待つ間に指で触れると、mode が変わった時点ではまだ解除するロックが無い
      if (screen.name !== 'playing' || mode.current === 'touch') input.exitLock();
    }
    ui.lockChanged();
  },
  lockFailed: () => dispatch(closingMenu ? 'granted' : 'refused'),
});

/** 固定を断られても、メニューに戻さずに泳ぐ */
let closingMenu = false;

// click の timeStamp は離した時刻なので、押した時刻を別に控える
addEventListener('pointerdown', (event) => (lastPress = { time: event.timeStamp }), true);

// 外を続けて 2 回押すと、2 回目は戻った先のボタンに当たる。キーで押したボタンは detail が 0
addEventListener(
  'click',
  (event) => {
    if (event.detail === 0 || !leftByOutside || lastPress === leftByOutside) return;
    const between = lastPress.time - leftByOutside.time;
    leftByOutside = null;
    if (between >= DOUBLE_PRESS) return;
    event.stopPropagation();
    event.preventDefault();
  },
  true,
);

function pressOutside() {
  if (!['select', 'settings', 'bed', 'menu'].includes(screen.name)) return;
  // ボタンを続けて 2 回押すと、2 回目は開いた画面の外に当たる
  if (lastPress.time - screenShown < DOUBLE_PRESS) return;
  leftByOutside = lastPress;
  if (screen.name === 'menu') closeMenu();
  else dispatch('back');
}

function closeMenu() {
  if (playingUnlocked) return dispatch('back');
  requestPlay();
  closingMenu = true;
}

function requestPlay() {
  closingMenu = false;
  audio.unlock();
  if (screen.pending) return;
  playingUnlocked = false;
  dispatch('request');
  // タッチの端末でロックを要求すると、拒否されてメニューに戻ることがある
  // 処理が数秒遅れたクリックでもロックは拒否されるので、固定せずに始めて次のクリックで固定する
  const inTime = navigator.userActivation?.isActive ?? true;
  if (input.canLockPointer && mode.current !== 'touch' && inTime) void input.requestLock();
  else dispatch('granted');
}

function openMenu() {
  input.exitLock();
  dispatch('paused');
}

ui.setLanguage(loadLanguage(storage, navigator.language));
ui.setInputMode(mode.current);
ui.showChoice(choice, player);
ui.showStyle(style);
if (shared) showCurrentPlace();
else ui.showStartPlace(starting.place);
ui.show(screen);

function start() {
  const renderer = createRenderer(canvas, import.meta.env.DEV || options.debug || loadShaderCheck(storage));
  document.body.dataset.depth = renderer.depthMode;
  audio.prepare();
  const terrainSource = createTerrainSource(terrain, renderer.maxTextureLayers);
  let settling = 0;
  if (options.debug) debugPanel = createDebugPanel(world, () => (needsRender = true));
  /** 大きさを変えると画面が消えるので、次の 1 回は必ず描く */
  let resized = false;
  const resize = () => {
    resized = true;
    renderer.resize(innerWidth, innerHeight, Math.min(devicePixelRatio, 1.5) * quality.current.scale, quality.current.samples);
    document.body.dataset.quality = `${settings.values.quality} ${quality.current.scale}`;
    needsRender = true;
  };
  /** 待っている間の輪を描いておく。最初に出すフレームで、コンパイルが止まらないように */
  let warmWaiting = () => Promise.resolve();
  canvas.addEventListener('webglcontextrestored', () => {
    void warmWaiting();
    terrainSource.restore();
    needsRender = true;
  });
  addEventListener('resize', resize);
  resize();
  settings.subscribe((values) => {
    if (quality.choose(values.quality)) resize();
    else document.body.dataset.quality = `${values.quality} ${quality.current.scale}`;
  });
  terrainSource.onChange = () => (needsRender = true);
  cloudBaker.onBaked(() => (needsRender = true));
  terrainSource.onError = () => ui.fail('terrainError');

  meshes.onLoad(() => (needsRender = true));
  const rifts = (stage = createStyleStage({
    renderer,
    createView: (next) =>
      createPictureBook(() => player, meshes, terrainSource, next, water, chorus, ability.abilities, () => photo.hidesWhale, bedtime.sleep, wildlife, () => quality.current,
        () => (screen.name === 'select' ? preview.swap.members : null)),
    load: (next) => meshes.load(player.species, player.variant, next === 'lowPoly' ? 'lowPoly' : 'near'),
    initial: style,
    floor: seabed,
    onEvent(event) {
      if (event === 'open') audio.playEffect('riftOpen');
      if (event === 'enter') audio.playEffect('riftPass');
      if (event === 'switch' && quality.style(rifts.rift.style)) resize();
      if (query.has('debug')) document.body.dataset.rift = `${rifts.rift.phase} ${rifts.rift.style}`;
    },
    onChange: () => (needsRender = true),
    // 泳いでいる間は、フレームの延びを調べながら作る。画風の一覧を開いている間は、泳いでいても調べない
    pacing: () => (screen.name === 'playing' && !ui.styleMenuOpen() ? 'paced' : 'free'),
    // 画風の一覧は世界を止めないので、開いていても描かない
    draws: () => screen.name !== 'playing',
  }));
  if (query.has('debug')) Object.assign((window as unknown as { whales: object }).whales, { rift: rifts.rift });
  rifts.view.preload();
  // 予熱に失敗しても、最初に描くときにコンパイルされるので遊べる
  const warm = (object: THREE.Object3D) => renderer.warmUp(object).catch((error: unknown) => console.error(error));
  warmWaiting = async () => void (await Promise.all(rifts.waitingMeshes.map(warm)));
  warmed = Promise.all([warm(rifts.view.warmUpTargets()), warmWaiting()]);
  const draw = () => {
    const { name } = screen;
    const { whale } = world;
    // 選択画面ではクジラと時計を止めたまま、泳ぐ動きと雨や波だけを進める。泳ぎと出入りは preview.swap が持つ
    const viewed = name === 'photo' ? photo.camera(whale, photoFloor) : name === 'select' ? preview.camera : camera;
    const swimming = { ...whale, yaw: name === 'select' ? preview.yaw : whale.yaw, roll: 0, yawRate: 0, speed: Math.min(whale.speed, MAX_SPEED), dash: 0, kick: createKick() };
    // 選択画面と写真は、止めた画を落ち着いて見る
    renderer.widen(name === 'select' || name === 'photo' ? 0 : dashWidening(whale.dash, reducedMotion.matches, kickSurge(whale, whale.tempo)));
    renderer.setFraming(name === 'photo' ? photo.framing() : ui.framing());
    const { view, pass } = rifts.update(name === 'select' ? { ...world, whale: swimming } : world, herd, renderer.aim(viewed));
    renderer.render(view, viewed, pass);
  };
  capture = (scale) =>
    new Promise((resolve, reject) => {
      // 16M 画素はスマホの canvas で扱える大きさ、PC は 4K の 2 倍まで
      const maxPixels = matchMedia('(pointer: coarse)').matches ? 16_777_216 : 33_177_600;
      const ratio = capturePixelRatio(innerWidth, innerHeight, devicePixelRatio, scale, renderer.maxImageSize, maxPixels);
      try {
        renderer.failed();
        renderer.resize(innerWidth, innerHeight, ratio);
        for (let i = 0; i < rifts.settleFrames; i++) draw();
        // メモリが足りないと例外にならずに黒い画になる
        if (renderer.failed()) return reject(new Error('could not draw at this size'));
        const { width, height } = canvas;
        // toBlob は呼んだ時点の画を取るので、すぐに元の大きさへ戻せる
        canvas.toBlob(
          (blob) => (blob ? resolve({ blob, width, height }) : reject(new Error('toBlob failed'))),
          'image/png',
        );
      } finally {
        resize();
      }
    });
  selector.choose(player);

  const started = performance.now();
  let last = performance.now();
  let drawn = -Infinity;
  const pace = createDrawPace();
  /** final でない呼び出しは、時間だけを進めて描かない */
  const frame = (now: number, final: boolean) => {
    const elapsed = Math.max(0, now - last) / 1000;
    const dt = Math.min(elapsed, MAX_DT);
    last = now;
    const { name, from } = screen;
    const moved = starting.take(rifts.busy);
    if (moved) {
      relayVoices.silence(surroundings.player);
      hush(chorus);
      relocate(world, camera, water, ability.abilities, moved);
      cruise.relocated();
      needsRender = true;
    }
    const advancing = name === 'playing' || name === 'title' || name === 'sleeping' || (name === 'settings' && from === 'title');
    const resting = name === 'sleeping' && bedtime.rest(elapsed, rifts.rift.phase === 'idle', player);
    if (resting) {
      observe(surroundings, world, camera);
      stepHerd(herd, surroundings, dt, floor);
      gatherSleepers(bedtime.sleep, herd, surroundings, player, seabed, dt);
      wakeHerd(world, herd, floor);
      stepChorus(chorus, herd, surroundings, dt);
      relayVoices(chorus.sounds, dt);
      stepWildlife(wildlife, world, herd, player.length, dt, floor);
      for (const sound of stepWaterStage(water, world, herd, player.length, dt, null, ability.abilities.gestures, player.species)) audio.playEffect(sound.name, sound);
      needsRender = true;
    } else if (advancing) {
      const { mouseSensitivity, touchSensitivity, invertY } = settings.values;
      const read =
        name === 'playing'
          ? mergeInputs(
              tuneInput(input.read(), mouseSensitivity, invertY),
              tuneInput(touch.read(), touchSensitivity, invertY),
            )
          : IDLE_INPUT;
      // 切り替え中も読み捨てる。読まないとマウスの移動が溜まって、操作が戻った瞬間にまとめて効く
      // 自動で泳いでいる途中の切り替えは、終わった後にそのまま続ける
      // 裂け目はクジラがくぐるので、開いたら止めておけない
      held &&= name !== 'playing' && !rifts.busy;
      const played = rifts.busy || held ? IDLE_INPUT : cruise.drive(name, read, dt);
      applyPlayerInput(world.whale, camera, played);
      // 波と天気は止めずに、クジラと時計だけを止める
      stepWorld(world, rifts.drive(world, read.dash ?? 0) ?? played, held ? 0 : dt, seabed);
      if (held) {
        world.time += dt;
        stepSkies(world, dt, seabed);
      }
      const freeLook = !rifts.busy && (played.lookingAround || cruise.holdsCamera);
      const cameraInput = { freeLook, title: name !== 'playing' && name !== 'sleeping' && !rifts.busy, calm: reducedMotion.matches };
      stepCamera(camera, world.whale, cameraInput, dt, cameraFloor);
      observe(surroundings, world, camera);
      stepHerd(herd, surroundings, dt, floor);
      wakeHerd(world, herd, floor);
      ability.step(dt);
      stepChorus(chorus, herd, surroundings, dt);
      relayVoices(chorus.sounds, dt);
      world.whale.position.x += herd.nudge.x;
      world.whale.position.y += herd.nudge.y;
      world.whale.position.z += herd.nudge.z;
      rifts.step(world, herd, camera, player.length, dt);
      stepWildlife(wildlife, world, herd, player.length, dt, floor);
      for (const sound of stepWaterStage(water, world, herd, player.length, dt, rifts.busy || held ? null : played, ability.abilities.gestures, player.species)) audio.playEffect(sound.name, sound);
      ui.tick(dt);
      needsRender = true;
    } else if (name === 'select') {
      const halfTan = sideHalfTan(verticalFov(innerWidth / innerHeight), innerWidth, innerHeight, ui.framing());
      const { position } = world.whale;
      const ahead = forwardVector(preview.yaw, bodyPitch(world.whale));
      stepSwap(
        preview.swap,
        dt,
        halfTan,
        (along) => seabed(position.x + ahead.x * along + world.origin.x, position.z + ahead.z * along + world.origin.z) - position.y - ahead.y * along,
        (along) => -position.y - ahead.y * along,
      );
      // 雨や波は world.time の経過秒で動く
      world.time += dt;
      preview.camera.lookYaw = preview.swap.lookYaw;
      preview.camera.scale = preview.swap.scale;
      stepCamera(preview.camera, { ...world.whale, yaw: preview.yaw, dash: 0, kick: createKick() }, { freeLook: true, title: false }, dt, cameraFloor);
      needsRender = true;
    }
    const hidden = screen.name === 'photo' || screen.name === 'select';
    if (rifts.wait(world, camera, player.length, elapsed, { visible: !hidden, calm: reducedMotion.matches })) needsRender = true;
    if (query.has('debug')) showWaitingState(rifts.waitingShown);
    ui.showPreparing(rifts.rift.phase === 'preparing');
    terrainSource.stream(world, camera);
    if (!terrainReady && terrainSource.isReady()) {
      terrainReady = true;
      const { generated, millisecondsPerChunk } = terrainSource.stats();
      document.body.dataset.terrain = JSON.stringify({
        milliseconds: Math.round(performance.now() - started),
        chunks: generated,
        millisecondsPerChunk: Number(millisecondsPerChunk.toFixed(2)),
      });
      if (document.body.dataset.whale) ui.ready();
    }
    if (prewarms && terrainReady && document.body.dataset.whale) rifts.prewarm(world, herd);
    const { whale, origin } = world;
    const { x, y, z } = camera.position;
    audio.update({
      ...swimSound(whale, advancing),
      altitude: whale.position.y - SEA_LEVEL,
      cloud: cloudDensityAt(world, whale.position),
      underwater: y < waveHeight(x + origin.x, z + origin.z, world.time),
      hour: world.clock.hour,
      rain: rainAt(world.weather.rain, whale.position.y - SEA_LEVEL),
      listener: { position: { x: x + origin.x, y, z: z + origin.z }, yaw: camera.yaw + camera.lookYaw },
    });
    photo.step(dt);
    if (!final) return;
    if (needsRender) settling = rifts.settleFrames;
    // 選択画面と写真モードは画を見て操作するので、用意の間も描く回数を減らさない
    const thinning = rifts.warming && screen.name !== 'photo' && screen.name !== 'select';
    if (settling > 0 && now - drawn >= drawInterval && (resized || pace.shouldDraw(now / 1000, interval, thinning))) {
      resized = false;
      drawn = now;
      draw();
      needsRender = false;
      settling--;
    }
  };
  let interval = 0;
  const tick = (now: number) => {
    interval = Math.max(0, now - last) / 1000;
    // 眠りは経過した時間をそのまま受け取る。裂け目が閉じるまでは、まだ眠り始めない
    const split = screen.name !== 'sleeping' || rifts.rift.phase !== 'idle';
    const { from, times } = split ? frameTimes(last, now, rifts.rift.phase) : { from: last, times: [now] };
    last = from;
    // 刻む前の間隔が描画の重さを表す。描画を間引く設定のときは当てにならない
    const swimming = screen.name === 'playing' || screen.name === 'title';
    // 大きさを変えると画面が消えるので、このフレームで描く前に変える
    // タイトルの間は先回りの用意でもフレームが長くなるので、重さの見積もりに入れない
    const preparing = rifts.rift.phase !== 'idle' || (screen.name === 'title' && rifts.prewarming);
    // 先回りの作業中のフレームは数えない。busy にすると溜めた分が毎回捨てられて、段が下がらない
    const measured = !drawInterval && swimming && !rifts.prewarmWorking;
    if (measured && quality.frame(interval, !terrainReady || preparing)) resize();
    times.forEach((time, i) => frame(time, i === times.length - 1));
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

const selector = createSelector<Individual>({
  async load({ species, variant }) {
    const [{ milliseconds }] = await Promise.all([meshes.load(species, variant, 'near'), warmed]);
    document.body.dataset.meshMilliseconds = String(Math.round(milliseconds));
  },
  shown(individual) {
    player = individual;
    camera.scale = cameraScaleFor(SPECIES[individual.species].length);
    if (screen.name === 'select') chooseSwimmer(preview.swap, individual);
    surroundings.player.length = individual.length;
    surroundings.player.species = individual.species;
    world.whale.tempo = SPECIES[individual.species].swim.tempo;
    needsRender = true;
    document.body.dataset.whale = `${individual.species} ${individual.variant} ${individual.length.toFixed(1)}`;
    if (terrainReady) ui.ready();
  },
  state(state) {
    ui.setSelectionState(state);
    if (state === 'failed' && !document.body.dataset.whale) ui.fail('meshError');
  },
});

try {
  start();
} catch (error) {
  console.error(error);
  ui.fail('webglError');
}
