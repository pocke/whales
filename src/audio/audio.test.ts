import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAudio } from './audio';
import { musicSegment } from './music';

const state = {
  speed: 14,
  altitude: 100,
  cloud: 0,
  underwater: false,
  hour: 12,
  listener: { position: { x: 0, y: 100, z: 0 }, yaw: 0 },
};

const param = () => ({
  value: 0,
  setValueAtTime() {},
  linearRampToValueAtTime() {},
  exponentialRampToValueAtTime() {},
  setTargetAtTime(target: number) {
    if (!Number.isFinite(target)) throw new TypeError('not finite');
  },
});

/** 呼び出しだけを受け付ける AudioContext の代わり。音は出ない */
function fakeContext({ broken = false } = {}) {
  const sources: ReturnType<typeof node>[] = [];
  const node = () => ({
    connect: (to: unknown) => to,
    disconnect() {},
    start: vi.fn(),
    stop: vi.fn(),
    setPeriodicWave() {},
    gain: param(),
    frequency: param(),
    Q: param(),
    pan: param(),
    playbackRate: param(),
    threshold: param(),
    knee: param(),
    ratio: param(),
    attack: param(),
    release: param(),
  });
  const source = () => {
    const created = node();
    sources.push(created);
    return created;
  };
  const context = {
    state: 'running',
    currentTime: 0,
    sampleRate: 8000,
    destination: {},
    sources,
    createGain: node,
    createBiquadFilter: node,
    createWaveShaper: node,
    createDynamicsCompressor: node,
    createStereoPanner: node,
    createConvolver: () => {
      if (broken) throw new Error('unsupported');
      return node();
    },
    createOscillator: source,
    createBufferSource: source,
    createPeriodicWave: () => ({}),
    createBuffer: (_: number, length: number, rate: number) => {
      const samples = new Float32Array(length);
      return { duration: length / rate, getChannelData: () => samples, copyToChannel() {} };
    },
    resume: vi.fn(async () => void (context.state = 'running')),
    suspend: vi.fn(async () => void (context.state = 'suspended')),
    close: vi.fn(async () => void (context.state = 'closed')),
  };
  return context;
}

const use = (context: ReturnType<typeof fakeContext>) => () => context as unknown as BaseAudioContext;

function fakeDocument() {
  const document = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal('document', document);
  return {
    hide(hidden: boolean) {
      document.hidden = hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    },
    operate: (type: string) => document.dispatchEvent(new Event(type)),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function useEverything(audio: ReturnType<typeof createAudio>) {
  audio.unlock();
  audio.setMuffled(true);
  audio.setMuted(true);
  audio.setVolumes({ music: 0.5 });
  audio.update(state);
  expect(audio.playCall('humpback', 'song', { position: { x: 1, y: 2, z: 3 }, seed: 1 })).toBeNull();
  expect(audio.playEffect('blow')).toBeNull();
  expect(audio.stats()).toEqual({ voices: 0, nodes: 0 });
  audio.dispose();
}

describe('createAudio', () => {
  it('does nothing where AudioContext does not exist', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    useEverything(createAudio());
  });

  it('does nothing when creating the context fails', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    useEverything(
      createAudio({
        createContext: () => {
          throw new Error('denied');
        },
      }),
    );
  });

  it('closes the context when the graph cannot be built', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const context = fakeContext({ broken: true });
    useEverything(createAudio({ createContext: use(context) }));
    expect(context.close).toHaveBeenCalled();
  });

  it('turns itself off instead of throwing when an update fails', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const context = fakeContext();
    const audio = createAudio({ createContext: use(context) });
    audio.unlock();
    expect(() => audio.update({ ...state, speed: Number.NaN })).not.toThrow();
    expect(context.close).toHaveBeenCalled();
    expect(audio.playEffect('blow')).toBeNull();
    expect(warn).toHaveBeenCalledOnce();
  });

  it('stops while the tab is hidden and accepts no sound then', () => {
    const tab = fakeDocument();
    const context = fakeContext();
    const audio = createAudio({ createContext: use(context) });
    audio.unlock();
    tab.hide(true);
    expect(context.state).toBe('suspended');
    expect(audio.playEffect('blow')).toBeNull();
    tab.hide(false);
    expect(context.state).toBe('running');
  });

  it('tries to resume again on the next operation when resuming was refused', () => {
    const tab = fakeDocument();
    const context = fakeContext();
    const audio = createAudio({ createContext: use(context) });
    audio.unlock();
    for (const type of ['pointerup', 'touchend', 'keydown']) {
      tab.hide(true);
      context.resume.mockImplementationOnce(() => Promise.reject(new Error('refused')));
      tab.hide(false);
      expect(context.state).toBe('suspended');
      tab.operate(type);
      expect(context.state).toBe('running');
    }
    audio.dispose();
    context.state = 'suspended';
    context.resume.mockClear();
    tab.operate('pointerup');
    expect(context.resume).not.toHaveBeenCalled();
  });

  it('does not queue sounds on a context which has stopped', () => {
    const context = fakeContext();
    const audio = createAudio({ createContext: use(context) });
    audio.unlock();
    context.state = 'suspended';
    // 作った直後は resume が終わる前でも受け付ける
    expect(audio.playEffect('button')).not.toBeNull();
    context.currentTime = 5;
    expect(audio.playEffect('button')).toBeNull();
  });

  it('stops the voice which it replaces', () => {
    const context = fakeContext();
    const audio = createAudio({ createContext: use(context) });
    audio.unlock();
    const first = context.sources.length;
    for (let i = 0; i < 5; i++) audio.playCall('orca', 'call', { seed: i, position: { x: 900 + i, y: 0, z: 0 } });
    const far = context.sources.slice(first);
    audio.playCall('orca', 'call', { seed: 9, position: { x: 20, y: 0, z: 0 } });
    // 作ったときに終了の予約で 1 回、止めるときにもう 1 回呼ぶ
    const stopped = far.filter((source) => source.stop.mock.calls.length === 2);
    expect(stopped.length).toBe(far.length / 5);
  });

  it('reads overlapping noises from different places', () => {
    const context = fakeContext();
    const audio = createAudio({ createContext: use(context) });
    audio.unlock();
    const first = context.sources.length;
    audio.playEffect('whoosh', { seed: 1 });
    audio.playEffect('whoosh', { seed: 1 });
    const [a, b] = context.sources.slice(first).map((source) => source.start.mock.calls[0][1]);
    expect(a).not.toBe(b);
  });

  it('makes the context ahead of time and starts it on unlock', () => {
    const context = fakeContext();
    context.state = 'suspended';
    const createContext = vi.fn(use(context));
    const audio = createAudio({ createContext });
    audio.prepare();
    expect(createContext).toHaveBeenCalledOnce();
    expect(audio.playEffect('button')).toBeNull();
    expect(context.resume).not.toHaveBeenCalled();
    audio.unlock();
    expect(createContext).toHaveBeenCalledOnce();
    expect(context.state).toBe('running');
  });

  it('starts over after being disposed', () => {
    const contexts = [fakeContext(), fakeContext()];
    let created = 0;
    const audio = createAudio({ createContext: () => contexts[created++] as unknown as BaseAudioContext });
    contexts[0].currentTime = 100;
    audio.unlock();
    audio.update(state);
    audio.dispose();
    audio.unlock();
    const before = contexts[1].sources.length;
    audio.update(state);
    expect(contexts[1].sources.length).toBeGreaterThan(before);
  });
});

describe('muting', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('suspends the context to save power, and no operation or tab change wakes it', () => {
    const tab = fakeDocument();
    const context = fakeContext();
    const audio = createAudio({ createContext: use(context) });
    audio.unlock();
    audio.setMuted(true);
    expect(context.state).toBe('suspended');
    tab.operate('pointerup');
    tab.hide(true);
    tab.hide(false);
    audio.unlock();
    expect(context.state).toBe('suspended');
    audio.setMuted(false);
    expect(context.state).toBe('running');
  });

  it('starts suspended when muted before the first operation', () => {
    fakeDocument();
    const context = fakeContext();
    const audio = createAudio({ createContext: use(context) });
    audio.setMuted(true);
    audio.unlock();
    expect(context.state).toBe('suspended');
    expect(audio.playEffect('blow')).toBeNull();
  });

  it('drops the sounds which were playing, so that unmuting does not resume them', () => {
    fakeDocument();
    const audio = createAudio({ createContext: use(fakeContext()) });
    audio.unlock();
    audio.playEffect('blow');
    expect(audio.stats().voices).toBe(1);
    audio.setMuted(true);
    expect(audio.stats().voices).toBe(0);
  });
});

describe('music', () => {
  const SEED = 3;
  const segment = (index: number) => musicSegment(SEED, index, state.hour);

  function setup() {
    let context = fakeContext();
    const audio = createAudio({ createContext: () => context as unknown as BaseAudioContext, musicSeed: SEED });
    audio.unlock();
    const updateAt = (time: number) => {
      context.currentTime = time;
      audio.update(state);
    };
    return {
      audio,
      updateAt,
      updates(count: number) {
        for (let i = 0; i < count; i++) updateAt(context.currentTime + 0.06);
      },
      booked: () => audio.stats().voices,
      startTimes: () => context.sources.map((source) => source.start.mock.calls[0]?.[0] as number),
      reopen() {
        audio.dispose();
        context = fakeContext();
        audio.unlock();
      },
    };
  }

  const expectBooked = (startTimes: number[], from: number, index: number) => {
    for (const { time } of segment(index).notes) expect(startTimes.some((at) => Math.abs(at - from - time) < 1e-9)).toBe(true);
  };

  it('books the first segment at once, each note at its time', () => {
    const { updateAt, booked, startTimes } = setup();
    updateAt(0);
    expect(booked()).toBe(segment(0).notes.length);
    expectBooked(startTimes(), 0, 0);
  });

  it('books a segment which comes later a note an update, each note at its time', () => {
    const { updateAt, updates, booked, startTimes } = setup();
    const first = segment(0);
    updateAt(0);
    updateAt(first.duration - 3.5);
    expect(booked()).toBe(first.notes.length + 1);
    updates(segment(1).notes.length);
    expect(booked()).toBe(first.notes.length + segment(1).notes.length);
    expectBooked(startTimes(), first.duration, 1);
  });

  it('books at once all the notes which are about to sound after a stall', () => {
    const { updateAt, booked } = setup();
    const [first, second] = [segment(0), segment(1)];
    updateAt(0);
    updateAt(first.duration - 3.5);
    updateAt(first.duration + 3);
    const rest = second.notes.slice(1);
    const due = rest.filter((note) => note.time <= 4).length;
    expect(due).toBeGreaterThan(1);
    expect(booked()).toBe(first.notes.length + 1 + due + Math.min(1, rest.length - due));
  });

  it.each([0.5, -1])('books a segment made late all at once (%s seconds before it starts)', (lead) => {
    const { updateAt, booked, startTimes } = setup();
    const [first, second] = [segment(0), segment(1)];
    updateAt(0);
    updateAt(first.duration - lead);
    expect(booked()).toBe(first.notes.length + second.notes.length);
    expectBooked(startTimes(), lead < 0 ? first.duration - lead + 0.5 : first.duration, 1);
  });

  it('forgets the notes not booked yet when closed', () => {
    const { updateAt, booked, reopen } = setup();
    updateAt(0);
    updateAt(segment(0).duration - 3.5);
    reopen();
    updateAt(0);
    expect(booked()).toBe(segment(2).notes.length);
  });
});
