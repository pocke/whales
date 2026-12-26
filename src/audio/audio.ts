import type { Vec3 } from '../sim/flight';
import { ambienceLevels, ambienceTimeConstant, type Surroundings } from './ambience';
import { whaleCall, type CallKind, type Species } from './calls';
import { effectScore, type EffectName } from './effects';
import { impulseResponse } from './impulse';
import { rainSamples } from './rainSamples';
import { musicBrightness, musicSegment, noteScore } from './music';
import type { Score } from './score';
import { spatialize, type Listener, type Spatial } from './spatial';
import { createSynth, noiseBuffer, type Voice } from './synth';
import { admit } from './voices';

export type { CallKind, EffectName, Listener, Species };

export interface AudioState extends Surroundings {
  listener: Listener;
  /** 蹴りの強さ (kick.amount) */
  kickAmount?: number;
}

/** どれも 0〜1 */
export interface Volumes {
  master: number;
  music: number;
  /** 効果音にもかかる */
  ambience: number;
  /** 鳴き声 */
  voices: number;
}

export const DEFAULT_VOLUMES: Volumes = { master: 0.8, music: 0.6, ambience: 0.8, voices: 0.9 };

export interface PlayOptions {
  /** 原点の移動を含む絶対座標。省くと聞き手のすぐそばで鳴り、後から setPosition しても動かない */
  position?: Vec3;
  /** 個体を表す整数。同じ値なら同じ声になる。小数は切り捨てる */
  seed?: number;
}

export interface CallOptions extends PlayOptions {
  /** 何回目の歌か。ザトウの歌は回を重ねるごとに形が変わる */
  variation?: number;
}

export interface EffectOptions extends PlayOptions {
  /** 潮吹きの長さと高さが種類で変わる */
  species?: Species;
}

export interface SoundHandle {
  /** 秒 */
  duration: number;
  setPosition(position: Vec3): void;
  stop(): void;
}

export interface AudioOptions {
  createContext?: () => BaseAudioContext;
  musicSeed?: number;
}

export const MAX_CALLS = 5;
export const MAX_EFFECTS = 8;
const MUSIC_LOOKAHEAD = 4;
/** 鳴り始めまでがこの秒数を切った音は、まとめて予約する。MUSIC_LOOKAHEAD より短くする */
const MUSIC_SOON = 1;
const UPDATE_INTERVAL = 0.05;
/** 音を作る処理が終わる前に開始時刻が来ないように空ける秒数 */
const LEAD = 0.05;
const GESTURES = ['pointerup', 'touchend', 'keydown'];

interface Playing {
  kind: 'call' | 'effect';
  voice: Voice;
  loudness: number;
  position?: Vec3;
  place(spatial: Spatial): void;
}

const NEARBY: Spatial = { gain: 1, cutoff: 16000, pan: 0, reverb: 0.18 };

/** 無音から ±0.7 まではそのまま通し、それより大きい値は 0.95 を超えないように丸める */
function softClipCurve() {
  const curve = new Float32Array(2049);
  for (let i = 0; i < curve.length; i++) {
    const x = (i / (curve.length - 1)) * 2 - 1;
    const over = Math.max(0, Math.abs(x) - 0.7);
    curve[i] = Math.sign(x) * (Math.min(Math.abs(x), 0.7) + 0.25 * Math.tanh(over / 0.25));
  }
  return curve;
}

function buildGraph(context: BaseAudioContext) {
  const gain = (value: number, to?: AudioNode) => {
    const node = context.createGain();
    node.gain.value = value;
    if (to) node.connect(to);
    return node;
  };
  const filter = (type: BiquadFilterType, frequency: number, q: number, to: AudioNode) => {
    const node = context.createBiquadFilter();
    node.type = type;
    node.frequency.value = frequency;
    node.Q.value = q;
    node.connect(to);
    return node;
  };

  const shaper = context.createWaveShaper();
  shaper.curve = softClipCurve();
  shaper.connect(context.destination);
  // DynamicsCompressor は縮めた分を勝手に持ち上げるので、後ろで下げる
  const trim = gain(0.55, shaper);
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = -14;
  limiter.knee.value = 8;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.005;
  limiter.release.value = 0.3;
  limiter.connect(trim);
  const master = gain(0, limiter);
  const mode = gain(1, master);
  const menu = filter('lowpass', 20000, 0, mode);
  const world = filter('lowpass', 18000, 0, menu);

  const convolver = context.createConvolver();
  const [left, right] = impulseResponse(context.sampleRate, 2.6, 11);
  const response = context.createBuffer(2, left.length, context.sampleRate);
  response.copyToChannel(left, 0);
  response.copyToChannel(right, 1);
  convolver.buffer = response;
  convolver.connect(world);
  const reverb = gain(1, convolver);

  const buses = {
    music: { dry: gain(0, menu) },
    ambience: { dry: gain(0, world) },
    voices: { dry: gain(0, world), wet: gain(0, reverb) },
    effects: { dry: gain(0, world), wet: gain(0, reverb) },
    // ボタンの音はメニューで鳴らすので、こもらせる段を通さない
    ui: { dry: gain(0, master) },
  };
  buses.music.dry.connect(gain(0.6, reverb));
  const noise = noiseBuffer(context, 5, 5);

  // ここから下は鳴らしっぱなしの環境音
  const loop = (rate: number) => {
    const node = context.createBufferSource();
    node.buffer = noise;
    node.loop = true;
    node.playbackRate.value = rate;
    node.start();
    return node;
  };
  const sway = (rate: number, depth: number, target: AudioParam) => {
    const oscillator = context.createOscillator();
    oscillator.frequency.value = rate;
    oscillator.connect(gain(depth)).connect(target);
    oscillator.start();
  };
  const air = loop(1);
  const water = loop(0.83);
  const out = buses.ambience.dry;

  const gust = gain(1, out);
  sway(0.071, 0.22, gust.gain);
  sway(0.183, 0.13, gust.gain);
  const windGain = gain(0, gust);
  const wind = filter('bandpass', 400, 0.7, windGain);
  // 1 本だけだと 5 秒ごとに同じ波形が繰り返すので、周期の違う 2 本を重ねる
  const blend = gain(0.7, wind);
  air.connect(blend);
  loop(0.79).connect(blend);
  const hissGain = gain(0, gust);
  air.connect(filter('highpass', 2600, 0, hissGain));

  const swell = gain(0.7, out);
  sway(0.11, 0.3, swell.gain);
  const seaGain = gain(0, swell);
  const sea = filter('lowpass', 500, 0, seaGain);
  water.connect(sea);
  const foam = gain(0.6, out);
  sway(0.14, 0.4, foam.gain);
  const surfGain = gain(0, foam);
  water.connect(filter('bandpass', 1900, 0.4, surfGain));
  const deepGain = gain(0, out);
  const depths = filter('lowpass', 170, 0, deepGain);
  // 雑音の素材は 5 秒で繰り返すので、長さの違う 2 本目を重ねて、低音の繰り返しを聞き取れなくする。
  // 2 本を足しても音量が変わらないように絞る
  const rumble = gain(0.7, depths);
  air.connect(rumble);
  loop(0.79).connect(rumble);

  // 雨は、ざあっという地の音と、粒の音を重ねる
  const rainGain = gain(0, out);
  loop(1.31).connect(filter('bandpass', 2400, 0.35, rainGain));
  const drops = context.createBuffer(1, context.sampleRate * 4, context.sampleRate);
  drops.copyToChannel(rainSamples(4, context.sampleRate, 7), 0);
  const patterGain = gain(0, out);
  const patterFilter = filter('highpass', 900, 0, patterGain);
  // 環境音と同じく、周期の違う 2 本を重ねて繰り返しを目立たなくする
  for (const rate of [1, 0.83]) {
    const patter = context.createBufferSource();
    patter.buffer = drops;
    patter.loop = true;
    patter.playbackRate.value = rate;
    patter.connect(patterFilter);
    patter.start();
  }

  return {
    master,
    mode,
    menu,
    world,
    buses,
    noise,
    ambience: {
      windGain: windGain.gain,
      windFrequency: wind.frequency,
      hissGain: hissGain.gain,
      seaGain: seaGain.gain,
      seaFrequency: sea.frequency,
      surfGain: surfGain.gain,
      deepGain: deepGain.gain,
      rainGain: rainGain.gain,
      patterGain: patterGain.gain,
      worldCutoff: world.frequency,
    },
  };
}

const defaultContext = (): BaseAudioContext => {
  const Context =
    window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  return new Context({ latencyHint: 'balanced' });
};

export function createAudio({ createContext = defaultContext, musicSeed = Date.now() }: AudioOptions = {}) {
  let engine: ReturnType<typeof start> | undefined;
  let failed = false;
  let prepared: BaseAudioContext | undefined;
  let volumes = { ...DEFAULT_VOLUMES };
  let muted = false;
  let muffled = false;
  let playing: Playing[] = [];
  let music: Voice[] = [];
  let listener: Listener = { position: { x: 0, y: 0, z: 0 }, yaw: 0 };
  let segment = 0;
  let nextSegment = 0;
  let unbooked: { score: Score; at: number }[] = [];
  let lastUpdate = -Infinity;

  const hidden = () => typeof document !== 'undefined' && document.hidden;
  const call = (method: 'resume' | 'suspend' | 'close') => {
    // 消音中は、どの経路からも起こさない
    if (method === 'resume' && muted) method = 'suspend';
    const context = engine?.context as Partial<AudioContext> | undefined;
    // iOS は操作の外で resume すると拒否する。次の操作でやり直す
    context?.[method]?.()?.catch(() => {});
  };
  const visibilityChanged = () => call(hidden() ? 'suspend' : 'resume');

  function start() {
    const context = prepared ?? createContext();
    prepared = undefined;
    try {
      const graph = buildGraph(context);
      return { context, graph, synth: createSynth(context, graph.noise) };
    } catch (error) {
      (context as Partial<AudioContext>).close?.().catch(() => {});
      throw error;
    }
  }

  // iOS は操作の外の resume を拒否することがあり、着信などでは visibilitychange なしに止まる
  const resumeByGesture = () => {
    const state = engine?.context.state;
    if (!hidden() && state !== 'running' && state !== 'closed') call('resume');
  };
  const listen = (method: 'addEventListener' | 'removeEventListener') => {
    if (typeof document === 'undefined') return;
    document[method]('visibilitychange', visibilityChanged);
    for (const type of GESTURES) document[method](type, resumeByGesture);
  };

  function close() {
    listen('removeEventListener');
    call('close');
    engine = undefined;
    playing = [];
    music = [];
    nextSegment = 0;
    unbooked = [];
    lastUpdate = -Infinity;
  }

  /** 音の失敗でゲームを止めないように、以後は何もしない */
  function disable(error: unknown) {
    failed = true;
    console.warn('audio is unavailable', error);
    close();
  }

  function applyVolumes(tau: number) {
    if (!engine) return;
    const { graph, context } = engine;
    const set = (param: AudioParam, value: number) => {
      if (tau) param.setTargetAtTime(value, context.currentTime, tau);
      else param.value = value;
    };
    set(graph.master.gain, muted ? 0 : volumes.master);
    for (const [name, bus] of Object.entries(graph.buses)) {
      const value = volumes[name === 'effects' || name === 'ui' ? 'ambience' : (name as keyof Volumes)];
      for (const node of Object.values(bus)) set(node.gain, value);
    }
    set(graph.menu.frequency, muffled ? 700 : 20000);
    set(graph.mode.gain, muffled ? 0.45 : 1);
  }

  function scheduleMusic(hour: number) {
    if (!engine) return;
    const now = engine.context.currentTime;
    // 鳴らし始めや停止の直後で区間を作るのが 1 秒以上遅れたら、分けて予約すると次の停止に間に合わないことがある
    const late = nextSegment < now + MUSIC_LOOKAHEAD - 1;
    if (nextSegment < now) nextSegment = now + 0.5;
    if (nextSegment <= now + MUSIC_LOOKAHEAD) {
      const { notes, duration } = musicSegment(musicSeed, segment++, hour);
      const brightness = musicBrightness(hour);
      unbooked.push(...notes.map((note) => ({ score: noteScore(note, brightness), at: nextSegment + note.time })));
      nextSegment += duration;
    }
    bookMusic(now, late ? Infinity : 1);
  }

  // 1 区間をまとめて予約するとフレームが長くなるので、すぐ鳴る音と spare 音だけを予約して、残りは次に回す
  function bookMusic(now: number, spare: number) {
    if (!engine) return;
    const { synth, graph } = engine;
    unbooked = unbooked.filter(({ score, at }) => {
      if (at > now + MUSIC_SOON && spare-- <= 0) return true;
      const voice = synth.play(score, graph.buses.music.dry, at, [], () => {
        music = music.filter((v) => v !== voice);
      });
      music.push(voice);
      return false;
    });
  }

  function play(kind: Playing['kind'], score: Score, position?: Vec3, interfaceSound = false): SoundHandle | null {
    if (!engine || hidden() || muted) return null;
    const { context, synth, graph } = engine;
    // 止まった context に予約すると、再開したときにまとめて鳴る。書き出し用の context は必ず進むので除く
    if (context.state !== 'running' && context.currentTime > 0 && !('startRendering' in context)) return null;
    const spatial = position ? spatialize(listener, position) : NEARBY;
    const same = playing.filter((p) => p.kind === kind);
    const { accept, evict } = admit(
      same.map((p) => p.loudness),
      spatial.gain,
      kind === 'call' ? MAX_CALLS : MAX_EFFECTS,
    );
    if (!accept) return null;
    if (evict !== undefined) {
      same[evict].voice.stop();
      playing = playing.filter((p) => p !== same[evict]);
    }

    const bus = kind === 'call' ? graph.buses.voices : graph.buses.effects;
    const muffle = context.createBiquadFilter();
    muffle.type = 'lowpass';
    muffle.Q.value = 0;
    const panner = context.createStereoPanner?.() ?? context.createGain();
    const dry = context.createGain();
    const wet = context.createGain();
    muffle.connect(panner);
    panner.connect(dry).connect(interfaceSound ? graph.buses.ui.dry : bus.dry);
    panner.connect(wet);
    if (!interfaceSound) wet.connect(bus.wet);
    const parameters = (s: Spatial): [AudioParam, number][] => [
      [muffle.frequency, s.cutoff],
      [dry.gain, s.gain],
      // 遠いほど直接の音より残響が目立つように、残響は距離でゆるく減らす
      [wet.gain, Math.sqrt(s.gain) * s.reverb],
      ...('pan' in panner ? ([[panner.pan, s.pan]] as [AudioParam, number][]) : []),
    ];
    for (const [param, value] of parameters(spatial)) param.value = value;

    const voice = synth.play(score, muffle, context.currentTime + LEAD, [muffle, panner, dry, wet], () => {
      playing = playing.filter((p) => p !== entry);
    });
    const entry: Playing = {
      kind,
      voice,
      loudness: spatial.gain,
      position: position && { ...position },
      place(next) {
        entry.loudness = next.gain;
        for (const [param, value] of parameters(next)) param.setTargetAtTime(value, context.currentTime, 0.1);
      },
    };
    playing.push(entry);
    return {
      duration: score.duration,
      setPosition(next) {
        if (entry.position) entry.position = { ...next };
      },
      stop: () => voice.stop(),
    };
  }

  return {
    /** context の生成は秒単位でメインスレッドを止める環境があるので、操作の前に済ませる */
    prepare() {
      if (failed || engine) return;
      try {
        prepared ??= createContext();
      } catch (error) {
        disable(error);
      }
    },
    /** ブラウザの自動再生の制限があるので、クリックやタップの処理の中で呼ぶ */
    unlock() {
      if (failed) return;
      try {
        if (!engine) {
          engine = start();
          applyVolumes(0);
          listen('addEventListener');
        }
        call('resume');
      } catch (error) {
        disable(error);
      }
    },
    /** 毎フレーム呼ぶ */
    update(state: AudioState) {
      listener = state.listener;
      if (!engine || muted) return;
      const { context, graph } = engine;
      const now = context.currentTime;
      if (now - lastUpdate < UPDATE_INTERVAL) return;
      lastUpdate = now;
      try {
        const levels = ambienceLevels(state);
        for (const [name, param] of Object.entries(graph.ambience)) {
          param.setTargetAtTime(levels[name as keyof typeof levels], now, ambienceTimeConstant(name, state.kickAmount));
        }
        for (const { position, place } of playing) if (position) place(spatialize(listener, position));
        scheduleMusic(state.hour);
      } catch (error) {
        disable(error);
      }
    },
    /** メニューを開いている間は、こもらせて小さくする */
    setMuffled(value: boolean) {
      if (muffled === value) return;
      muffled = value;
      applyVolumes(0.15);
    },
    setMuted(value: boolean) {
      muted = value;
      // context を止めるだけだと、解除したときに鳴りかけの音の続きが鳴る
      if (muted) {
        for (const { voice } of playing) voice.stop();
        playing = [];
      }
      applyVolumes(0.05);
      call(value || hidden() ? 'suspend' : 'resume');
    },
    setVolumes(next: Partial<Volumes>) {
      volumes = { ...volumes, ...next };
      applyVolumes(0.05);
    },
    playCall(species: Species, kind: CallKind, { position, seed = 0, variation = 0 }: CallOptions = {}) {
      try {
        return play('call', whaleCall(species, kind, seed, variation), position);
      } catch (error) {
        disable(error);
        return null;
      }
    },
    playEffect(name: EffectName, { position, seed = 0, species }: EffectOptions = {}) {
      try {
        return play('effect', effectScore(name, seed, species), position, name === 'button');
      } catch (error) {
        disable(error);
        return null;
      }
    },
    stats: () => ({ voices: playing.length + music.length, nodes: engine?.synth.nodes() ?? 0 }),
    dispose: close,
  };
}

export type GameAudio = ReturnType<typeof createAudio>;
