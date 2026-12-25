import { expect, test } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'vite';
import { CALL_KINDS, SPECIES, type Species } from '../src/audio/calls';
import { EFFECTS } from '../src/audio/effects';
import type * as Harness from './audioHarness';

declare const audioHarness: typeof Harness;

/** 指定すると、そこへスペクトログラムを書き出す */
const SHOTS = process.env.AUDIO_SHOTS;

let code = '';
test.beforeAll(async () => {
  const result = await build({
    configFile: false,
    logLevel: 'error',
    build: {
      write: false,
      lib: { entry: join(import.meta.dirname, 'audioHarness.ts'), formats: ['iife'], name: 'audioHarness' },
    },
  });
  code = (Array.isArray(result) ? result[0] : (result as Exclude<typeof result, { on: unknown }>)).output[0].code;
});

test.beforeEach(async ({ page }) => {
  await page.goto('about:blank');
  await page.addScriptTag({ content: code });
});

function save(name: string, image: string | undefined) {
  if (!SHOTS || !image) return;
  mkdirSync(SHOTS, { recursive: true });
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(image.split(',')[1], 'base64'));
}

// BANDS の区切り: 0, 40, 150, 400, 1k, 2k, 4k, 8k, 22k
const share = (shares: number[], from: number, to: number) => shares.slice(from, to).reduce((a, b) => a + b, 0);
const EXPECTED: Record<Species, (shares: number[]) => void> = {
  blue: (s) => {
    expect(share(s, 1, 3)).toBeGreaterThan(0.8);
    // 小さいスピーカーでも聞こえる高さにも成分がある
    expect(share(s, 2, 4)).toBeGreaterThan(0.08);
  },
  humpback: (s) => expect(share(s, 1, 5)).toBeGreaterThan(0.85),
  sperm: (s) => expect(share(s, 3, 7)).toBeGreaterThan(0.7),
  orca: (s) => expect(share(s, 3, 7)).toBeGreaterThan(0.85),
  narwhal: (s) => expect(share(s, 5, 8)).toBeGreaterThan(0.85),
};

const sounds: Harness.Sound[] = [
  ...SPECIES.flatMap((species) => CALL_KINDS.map((kind) => ({ type: 'call' as const, species, kind }))),
  ...EFFECTS.map((name) => ({ type: 'effect' as const, name })),
];

test('every sound is audible, does not clip, and starts and ends without a step', async ({ page }) => {
  test.setTimeout(240_000);
  for (const sound of sounds) {
    const label = sound.type === 'call' ? `${sound.species}-${sound.kind}` : sound.name;
    const dry = await page.evaluate((s) => audioHarness.renderDry(s), sound);
    const wet = await page.evaluate(([s, image]) => audioHarness.renderSound(s, image), [sound, !!SHOTS] as const);
    save(label, wet.image);
    if (SHOTS) {
      const shares = wet.shares.map((s) => Math.round(s * 100)).join(' ');
      console.log(label, dry.duration.toFixed(1), 'dry', dry.peak.toFixed(3), dry.rms.toFixed(3), 'out', wet.peak.toFixed(3), wet.rms.toFixed(3), '|', shares);
    }
    expect(dry.peak, label).toBeGreaterThan(0.02);
    expect(dry.peak, label).toBeLessThan(1);
    expect(dry.before, label).toBe(0);
    expect(dry.start, label).toBeLessThan(dry.peak * 0.15);
    expect(dry.end, label).toBeLessThan(dry.peak * 0.05);
    expect(dry.after, label).toBeLessThan(0.001);
    expect(wet.peak, label).toBeGreaterThan(0.01);
    expect(wet.peak, label).toBeLessThan(1);
    expect(wet.last, label).toBeLessThan(0.005);
    if (sound.type === 'call') EXPECTED[sound.species](wet.shares);
  }
});

test('wind and sea follow speed and height, and music sounds through the day', async ({ page }) => {
  test.setTimeout(240_000);
  const bed = async (name: string, seconds: number, change: object, musicOnly = false) => {
    const result = await page.evaluate(
      (args) => audioHarness.renderBed(...args),
      [seconds, change, SHOTS ? name : undefined, musicOnly] as const,
    );
    save(name, result.image);
    if (SHOTS) console.log(name, result.peak.toFixed(3), result.rms.toFixed(4), result.shares.map((s) => Math.round(s * 100)).join(' '));
    expect(result.peak, name).toBeLessThan(1);
    return result;
  };
  const slow = await bed('wind-slow', 12, { speed: 6, altitude: 600 });
  const fast = await bed('wind-fast', 12, { speed: 28, altitude: 600 });
  const sea = await bed('sea', 12, { speed: 14, altitude: 12 });
  const cloud = await bed('cloud', 12, { speed: 28, altitude: 600, cloud: 1 });
  const under = await bed('underwater', 12, { underwater: true, altitude: -20 });
  expect(slow.rms).toBeGreaterThan(0.002);
  expect(fast.rms).toBeGreaterThan(slow.rms * 1.5);
  expect(sea.rms).toBeGreaterThan(slow.rms);
  expect(share(cloud.shares, 4, 8)).toBeLessThan(share(fast.shares, 4, 8));
  expect(under.rms).toBeGreaterThan(0.002);
  expect(share(under.shares, 4, 8)).toBeLessThan(0.02);
  for (const hour of [6, 12, 18, 0]) {
    const music = await bed(`music-${hour}h`, 60, { hour }, true);
    expect(music.rms, `${hour}h`).toBeGreaterThan(0.005);
  }
});

test('keeps the number of voices and nodes bounded', async ({ page }) => {
  test.setTimeout(240_000);
  const crowd = await page.evaluate(() => audioHarness.renderCrowd());
  expect(crowd.voices).toBeLessThanOrEqual(5 + 8);
  expect(crowd.accepted).toBeLessThanOrEqual(5);
  expect(crowd.peak).toBeLessThan(1);

  const counts = await page.evaluate(() => audioHarness.renderLong(600));
  const most = (from: number, to: number) => Math.max(...counts.slice(from, to).map((c) => c.nodes));
  const half = Math.floor(counts.length / 2);
  if (SHOTS) console.log('nodes', most(0, half), most(half, counts.length), counts.at(-1));
  expect(most(half, counts.length)).toBeLessThan(most(0, half) * 1.3 + 20);
  expect(most(0, counts.length)).toBeLessThan(250);
});

test('mutes, muffles, pans and replaces the quietest voice', async ({ page }) => {
  const call: Harness.Sound = { type: 'call', species: 'orca', kind: 'call' };
  const button: Harness.Sound = { type: 'effect', name: 'button' };
  const render = (sound: Harness.Sound, control: Parameters<typeof Harness.renderControl>[1]) =>
    page.evaluate((args) => audioHarness.renderControl(...args), [sound, control] as const);
  const plain = await render(call, 'plain');
  expect((await render(call, 'muted')).left).toBeLessThan(plain.left * 0.01);
  expect((await render(call, 'muffled')).left).toBeLessThan(plain.left * 0.4);
  expect((await render(button, 'muffled')).left).toBeGreaterThan((await render(button, 'plain')).left * 0.9);
  const right = await render(call, 'right');
  expect(right.right).toBeGreaterThan(right.left * 1.5);
  const moved = await render(call, 'movedLeft');
  expect(moved.left).toBeGreaterThan(moved.right * 1.5);
  expect(await page.evaluate(() => audioHarness.renderEviction())).toEqual({ far: 5, near: true, voices: 5 });
});

test('releases a long song stopped before most of it has started', async ({ page }) => {
  const result = await page.evaluate(() => audioHarness.renderStoppedSong());
  expect(result.before.voices).toBe(1);
  expect(result.after).toEqual({ voices: 0, nodes: 0 });
});

test('fades out a sound stopped on the way and releases its nodes', async ({ page }) => {
  const result = await page.evaluate(() => audioHarness.renderStopped());
  expect(result.stopping).toBeLessThanOrEqual(result.playing * 1.2);
  expect(result.after).toBeLessThan(0.001);
  expect(result.nodes).toBe(0);
});
