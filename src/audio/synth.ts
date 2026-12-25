import { clickSamples } from './clicks';
import { seeded } from './random';
import type { Contour, Envelope, Filter, Score, Tone } from './score';

/** 1 つの音を作ったノードの集まり。全部の音源が止まったら切り離す */
export interface Voice {
  stop(): void;
}

export interface Synth {
  /** 作って、まだ切り離していないノードの数 */
  nodes(): number;
  /** 鳴り終わるか stop() されるまで output へ流す。gain と filter で音を整える */
  play(score: Score, output: AudioNode, when: number, extra?: AudioNode[], onEnd?: () => void): Voice;
}

const FADE = 0.08;

export function noiseBuffer(context: BaseAudioContext, seconds: number, seed: number) {
  const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * seconds), context.sampleRate);
  const samples = buffer.getChannelData(0);
  const next = seeded(seed);
  let low = 0;
  for (let i = 0; i < samples.length; i++) {
    const white = next() * 2 - 1;
    low = 0.96 * low + 0.04 * white;
    samples[i] = low * 2.5 + white * 0.25;
  }
  return buffer;
}

function follow(param: AudioParam, contour: Contour, start: number, duration: number) {
  param.setValueAtTime(contour[0][1], start);
  for (const [at, value] of contour.slice(1)) param.exponentialRampToValueAtTime(value, start + at * duration);
}

export function createSynth(context: BaseAudioContext, noise = noiseBuffer(context, 5, 5)): Synth {
  let noiseOffset = 0;
  const waves = new Map<string, PeriodicWave>();
  let live = 0;

  function wave(partials: Tone['partials']) {
    const key = partials.join(';');
    let cached = waves.get(key);
    if (!cached) {
      const size = Math.max(...partials.map(([n]) => n)) + 1;
      const real = new Float32Array(size);
      const imaginary = new Float32Array(size);
      for (const [n, amplitude] of partials) imaginary[n] = amplitude;
      cached = context.createPeriodicWave(real, imaginary);
      waves.set(key, cached);
    }
    return cached;
  }

  function play(score: Score, output: AudioNode, when: number, extra: AudioNode[] = [], onEnd?: () => void): Voice {
    const nodes: AudioNode[] = [...extra];
    const sources: AudioScheduledSourceNode[] = [];
    live += extra.length;
    let remaining = 0;

    const keep = <T extends AudioNode>(node: T) => {
      nodes.push(node);
      live++;
      return node;
    };
    const release = () => {
      for (const node of nodes) node.disconnect();
      live -= nodes.length;
      nodes.length = 0;
      onEnd?.();
    };
    const source = <T extends AudioScheduledSourceNode>(node: T, start: number, stop: number, offset?: number) => {
      sources.push(node);
      remaining++;
      node.onended = () => {
        if (--remaining === 0) release();
      };
      if (offset === undefined) node.start(start);
      else (node as unknown as AudioBufferSourceNode).start(start, offset);
      node.stop(stop);
      return keep(node);
    };
    const gain = (value: number) => {
      const node = keep(context.createGain());
      node.gain.value = value;
      return node;
    };

    const bus = gain(1);
    bus.connect(output);

    function envelope({ attack, release: fade, duration, gain: peak }: Envelope, start: number) {
      const node = gain(0);
      node.gain.setValueAtTime(0, start);
      node.gain.linearRampToValueAtTime(peak, start + attack);
      node.gain.setValueAtTime(peak, start + duration - fade);
      node.gain.linearRampToValueAtTime(0, start + duration);
      node.connect(bus);
      return node;
    }

    function filter({ type, contour, q }: Filter, start: number, duration: number, into: AudioNode) {
      const node = keep(context.createBiquadFilter());
      node.type = type;
      node.Q.value = q;
      follow(node.frequency, contour, start, duration);
      node.connect(into);
      return node;
    }

    function modulate(rate: number, depth: number, target: AudioParam, start: number, stop: number) {
      const oscillator = context.createOscillator();
      oscillator.frequency.value = rate;
      const amount = gain(depth);
      oscillator.connect(amount).connect(target);
      source(oscillator, start, stop);
    }

    for (const tone of score.tones) {
      const start = when + tone.start;
      const stop = start + tone.duration + 0.02;
      let into: AudioNode = envelope(tone, start);
      if (tone.filter) into = filter(tone.filter, start, tone.duration, into);
      if (tone.am) {
        const node = gain(1 - tone.am.depth / 2);
        node.connect(into);
        modulate(tone.am.rate, tone.am.depth / 2, node.gain, start, stop);
        into = node;
      }
      const oscillator = context.createOscillator();
      oscillator.setPeriodicWave(wave(tone.partials));
      follow(oscillator.frequency, tone.contour, start, tone.duration);
      if (tone.vibrato) modulate(tone.vibrato.rate, tone.vibrato.depth, oscillator.frequency, start, stop);
      oscillator.connect(into);
      source(oscillator, start, stop);
    }

    for (const part of score.noises) {
      const start = when + part.start;
      const node = context.createBufferSource();
      node.buffer = noise;
      node.loop = true;
      node.connect(filter(part.filter, start, part.duration, envelope(part, start)));
      // 同じ位置から読むと、重なった音どうしが同じ波形になって干渉する
      noiseOffset = (noiseOffset + 1.37) % noise.duration;
      source(node, start, start + part.duration + 0.02, noiseOffset);
    }

    score.clicks.forEach((train, i) => {
      const samples = clickSamples(train, context.sampleRate, i + 1);
      const buffer = context.createBuffer(1, samples.length, context.sampleRate);
      buffer.copyToChannel(samples, 0);
      const node = context.createBufferSource();
      node.buffer = buffer;
      node.connect(bus);
      const start = when + train.start;
      source(node, start, start + train.duration);
    });

    let stopped = false;
    return {
      stop() {
        if (stopped || nodes.length === 0) return;
        stopped = true;
        const now = context.currentTime;
        bus.gain.setTargetAtTime(0, now, FADE / 5);
        for (const node of sources) node.stop(now + FADE);
      },
    };
  }

  return { nodes: () => live, play };
}
