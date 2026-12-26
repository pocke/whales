import { describe, expect, it } from 'vitest';
import { whaleCall } from '../audio/calls';
import type { SpeciesId } from '../whale/species';
import { callOut, muteChorus, passSong, createChorus, PLAYER_CALL_INTERVAL, singOut, SONG_REST, stepChorus, VOICES, type Chorus, type Sound } from './chorus';
import { createHerd, createSurroundings, stepHerd, type Herd, type Surroundings } from './herd';

const DT = 1 / 20;
/** どの歌よりも長い秒数 */
const LONGEST_SONG = 70;

/** 指定の種の群れだけを残し、プレイヤーから distance の位置に置く */
function scene(species: SpeciesId, player: SpeciesId, distance: number) {
  const around = createSurroundings(14, player);
  let herd!: Herd;
  for (let seed = 1; ; seed++) {
    herd = createHerd(seed);
    stepHerd(herd, around, DT, () => 0);
    if (herd.pods.some((pod) => pod.species === species)) break;
  }
  herd.pods = herd.pods.filter((pod) => pod.species === species).slice(0, 1);
  herd.nextSpawn = herd.lastEncounter = Infinity;
  const [pod] = herd.pods;
  const [first] = pod.whales;
  around.player.x = first.position.x - distance;
  around.player.y = first.position.y;
  around.player.z = first.position.z;
  return { herd, around, pod, chorus: createChorus(1) };
}

function listen(chorus: Chorus, herd: Herd, around: Surroundings, seconds: number) {
  const heard: (Sound & { at: number })[] = [];
  for (let i = 0; i < seconds / DT; i++) {
    herd.time += DT;
    stepChorus(chorus, herd, around, DT);
    for (const sound of chorus.sounds) heard.push({ ...sound, at: herd.time });
    chorus.sounds.length = 0;
  }
  return heard;
}

describe('calling', () => {
  it('sounds at once and spreads a ring from the player', () => {
    const { herd, around, chorus } = scene('orca', 'orca', 5000);
    expect(callOut(chorus, herd, around, 42)).toBe(true);
    expect(chorus.sounds).toEqual([
      {
        species: 'orca',
        kind: 'call',
        seed: 42,
        position: { x: around.player.x, y: around.player.y, z: around.player.z },
        follow: around.player,
      },
    ]);
    expect(chorus.rings.filter((r) => r.kind === 'call' && r.start === herd.time)).toHaveLength(1);
  });

  it('ignores calls made again too soon', () => {
    const { herd, around, chorus } = scene('orca', 'orca', 5000);
    callOut(chorus, herd, around, 1);
    herd.time += PLAYER_CALL_INTERVAL - 0.1;
    expect(callOut(chorus, herd, around, 1)).toBe(false);
    herd.time += 0.2;
    expect(callOut(chorus, herd, around, 1)).toBe(true);
  });

  it('is answered by the same species later the farther it is, with rings at both ends', () => {
    const answered = (distance: number) => {
      const { herd, around, chorus } = scene('humpback', 'humpback', distance);
      callOut(chorus, herd, around, 1);
      chorus.sounds.length = 0;
      const start = herd.time;
      const [reply] = listen(chorus, herd, around, 20).filter((s) => s.kind === 'reply');
      expect(reply.species).toBe('humpback');
      expect(chorus.rings.some((r) => r.kind === 'reply')).toBe(true);
      expect(chorus.rings.some((r) => r.kind === 'toward')).toBe(true);
      return reply.at - start;
    };
    expect(answered(1200) - answered(200)).toBeGreaterThan(2);
  });

  it('points the ring around the player at the whale which answered', () => {
    const { herd, around, chorus, pod } = scene('humpback', 'humpback', 400);
    callOut(chorus, herd, around, 1);
    for (let i = 0; i < 20 / DT && !chorus.rings.some((r) => r.kind === 'toward'); i++) listen(chorus, herd, around, DT);
    const ring = chorus.rings.find((r) => r.kind === 'toward')!;
    const { position } = pod.whales[0];
    const expected = Math.atan2(position.z - around.player.z, position.x - around.player.x);
    expect(Math.cos(ring.bearing - expected)).toBeGreaterThan(0.95);
  });

  it('is not answered by whales out of hearing', () => {
    const { herd, around, chorus } = scene('narwhal', 'narwhal', VOICES.narwhal.range + 200);
    callOut(chorus, herd, around, 1);
    chorus.sounds.length = 0;
    expect(listen(chorus, herd, around, 30)).toEqual([]);
  });

  it('brings a pod of the same species closer, but not one of another species', () => {
    const after = (species: SpeciesId, player: SpeciesId) => {
      const { herd, around, chorus, pod } = scene(species, player, 500);
      callOut(chorus, herd, around, 1);
      listen(chorus, herd, around, 20);
      return pod.drawnUntil > herd.time;
    };
    expect(after('sperm', 'sperm')).toBe(true);
    expect(after('sperm', 'orca')).toBe(false);
  });

  it('is sometimes answered by other species', () => {
    let answers = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const { herd, around, chorus } = scene('sperm', 'orca', 300);
      chorus.random = createChorus(seed).random;
      callOut(chorus, herd, around, 1);
      chorus.sounds.length = 0;
      if (listen(chorus, herd, around, 8).some((s) => s.kind === 'reply')) answers++;
    }
    expect(answers).toBeGreaterThan(5);
    expect(answers).toBeLessThan(30);
  });

  it('goes on between other whales now and then, without the player', () => {
    const { herd, around, chorus } = scene('orca', 'blue', 300);
    const heard = listen(chorus, herd, around, 300);
    expect(heard.filter((s) => s.kind === 'call').length).toBeGreaterThan(3);
    expect(heard.filter((s) => s.kind === 'call').length).toBeLessThan(30);
    expect(heard.some((s) => s.kind === 'reply')).toBe(true);
    expect(chorus.rings.some((r) => r.kind === 'distant')).toBe(true);
  });

  it('is not started by a pod which is fading away', () => {
    const { herd, around, chorus, pod } = scene('orca', 'blue', 300);
    pod.leaving = true;
    expect(listen(chorus, herd, around, 300)).toEqual([]);
  });

  it('includes a long song now and then from a humpback nearby, which follows the singer', () => {
    const { herd, around, chorus, pod } = scene('humpback', 'blue', 300);
    const songs = listen(chorus, herd, around, 1800).filter((s) => s.kind === 'song');
    expect(songs.length).toBeGreaterThan(1);
    for (let i = 1; i < songs.length; i++) expect(songs[i].at - songs[i - 1].at).toBeGreaterThan(SONG_REST);
    expect(pod.whales.map((w) => w.position)).toContain(songs[0].follow);
    expect(new Set(songs.map((s) => s.variation)).size).toBe(songs.length);
  });

  it('lets every voice follow the whale which makes it', () => {
    const { herd, around, chorus, pod } = scene('humpback', 'humpback', 400);
    callOut(chorus, herd, around, 1);
    chorus.sounds.length = 0;
    const heard = listen(chorus, herd, around, 600).filter((sound) => sound.kind !== 'song');
    expect(heard.length).toBeGreaterThan(3);
    for (const sound of heard) expect(pod.whales.map((w) => w.position)).toContain(sound.follow);
  });

  it('makes no other voice for the player while their song goes on', () => {
    const { herd, around, chorus } = scene('humpback', 'humpback', 5000);
    singOut(chorus, herd, around, 7);
    const length = whaleCall('humpback', 'song', 7, 0).duration;
    herd.time += length - 1;
    expect(callOut(chorus, herd, around, 7)).toBe(false);
    expect(singOut(chorus, herd, around, 7)).toBe(false);
    herd.time += 1.1;
    expect(callOut(chorus, herd, around, 7)).toBe(true);
  });

  it('keeps a singing humpback from calling over its own song', () => {
    const { herd, around, chorus, pod } = scene('humpback', 'blue', 300);
    pod.whales = pod.whales.slice(0, 1);
    const heard = listen(chorus, herd, around, 1800);
    const songs = heard.filter((sound) => sound.kind === 'song');
    expect(songs.length).toBeGreaterThan(1);
    for (const song of songs) {
      const end = song.at + whaleCall('humpback', 'song', song.seed, song.variation!).duration;
      expect(heard.filter((sound) => sound.at > song.at && sound.at < end)).toEqual([]);
    }
  });

  it('does not let the player start a song over their own call', () => {
    const { herd, around, chorus } = scene('humpback', 'humpback', 5000);
    callOut(chorus, herd, around, 7);
    const length = whaleCall('humpback', 'call', 7).duration;
    herd.time += length - 0.1;
    expect(singOut(chorus, herd, around, 7)).toBe(false);
    herd.time += 0.2;
    expect(singOut(chorus, herd, around, 7)).toBe(true);
  });

  it('does not have a humpback start a song over its own call', () => {
    const { herd, around, chorus, pod } = scene('humpback', 'blue', 60);
    pod.whales = pod.whales.slice(0, 1);
    chorus.turns.set(pod, Infinity);
    pod.company = { slot: { x: 0, y: 0, z: 0 }, strayed: 0 };
    expect(listen(chorus, herd, around, 5).map((sound) => sound.kind)).toContain('reply');
    pod.company = { slot: { x: 0, y: 0, z: 0 }, strayed: 0 };
    chorus.greeted.delete(pod);
    let replied = false;
    for (let i = 0; i < 100 && !replied; i++) replied = listen(chorus, herd, around, DT).length > 0;
    expect(replied).toBe(true);
    for (let i = 0; i < 20; i++) {
      chorus.turns.set(pod, herd.time);
      chorus.nextSong = 0;
      chorus.sounds.length = 0;
      stepChorus(chorus, herd, around, DT);
      expect(chorus.sounds.filter((sound) => sound.kind === 'song')).toEqual([]);
    }
  });

  it('has another of the pod reply when the one picked is singing', () => {
    const { herd, around, chorus, pod } = scene('humpback', 'blue', 60);
    const [first, second] = pod.whales;
    pod.whales = [first, second];
    chorus.turns.set(pod, Infinity);
    pod.company = { slot: { x: 0, y: 0, z: 0 }, strayed: 0 };
    const nearest = [first, second].sort((a, b) => a.position.x - b.position.x)[0];
    const other = nearest === first ? second : first;
    chorus.singing.set(nearest, Infinity);
    const heard = listen(chorus, herd, around, 20);
    expect(heard.map((sound) => sound.follow)).toEqual([other.position]);
  });

  it('shows where the pod is and draws it when every whale of it is singing', () => {
    const { herd, around, chorus, pod } = scene('humpback', 'humpback', 300);
    chorus.turns.set(pod, Infinity);
    for (const whale of pod.whales) chorus.singing.set(whale, Infinity);
    callOut(chorus, herd, around, 7);
    chorus.sounds.length = 0;
    expect(listen(chorus, herd, around, 20)).toEqual([]);
    expect(chorus.rings.filter((r) => r.kind === 'reply' || r.kind === 'toward').map((r) => r.kind).sort()).toEqual([
      'reply',
      'toward',
    ]);
    expect(pod.drawnUntil).toBeGreaterThan(herd.time);
  });

  it('answers with a voice once a whale of the pod has finished its song', () => {
    const { herd, around, chorus, pod } = scene('humpback', 'humpback', 300);
    chorus.turns.set(pod, Infinity);
    const [first, ...rest] = pod.whales;
    for (const whale of rest) chorus.singing.set(whale, herd.time + 60);
    chorus.singing.set(first, herd.time + 30);
    callOut(chorus, herd, around, 7);
    herd.time += 10;
    callOut(chorus, herd, around, 7);
    chorus.sounds.length = 0;
    expect(listen(chorus, herd, around, 19)).toEqual([]);
    expect(listen(chorus, herd, around, 25).map((sound) => sound.follow)).toEqual([first.position]);
  });

  it('still answers after the songs when the pod has only just welcomed the player', () => {
    const { herd, around, chorus, pod } = scene('humpback', 'humpback', 300);
    chorus.turns.set(pod, Infinity);
    for (const whale of pod.whales) chorus.singing.set(whale, herd.time + 30);
    callOut(chorus, herd, around, 7);
    // 返事の番より後に迎えの合図の番が来るように、迎えを先に予約しておく
    chorus.pending.push({ at: herd.time + 15, npc: pod.whales[0]!, pod, toPlayer: true, kind: 'reply', greeting: true });
    chorus.sounds.length = 0;
    expect(listen(chorus, herd, around, 45)).toHaveLength(1);
  });

  it('answers later still when the pod has started singing again', () => {
    const { herd, around, chorus, pod } = scene('humpback', 'humpback', 300);
    chorus.turns.set(pod, Infinity);
    for (const whale of pod.whales) chorus.singing.set(whale, herd.time + 30);
    callOut(chorus, herd, around, 7);
    chorus.sounds.length = 0;
    listen(chorus, herd, around, 20);
    for (const whale of pod.whales) chorus.singing.set(whale, herd.time + 30);
    expect(listen(chorus, herd, around, 25)).toEqual([]);
    expect(listen(chorus, herd, around, 20)).toHaveLength(1);
  });

  it('gives no late answer from a pod which has been left out of hearing', () => {
    const { herd, around, chorus, pod } = scene('humpback', 'humpback', 300);
    chorus.turns.set(pod, Infinity);
    for (const whale of pod.whales) chorus.singing.set(whale, herd.time + 30);
    callOut(chorus, herd, around, 7);
    chorus.sounds.length = 0;
    listen(chorus, herd, around, 10);
    around.player.x -= VOICES.humpback.range;
    expect(listen(chorus, herd, around, 40)).toEqual([]);
  });

  it('counts the time away from the game towards the song of the player', () => {
    const { herd, around, chorus } = scene('humpback', 'humpback', 5000);
    singOut(chorus, herd, around, 7);
    passSong(chorus, whaleCall('humpback', 'song', 7, 0).duration);
    expect(callOut(chorus, herd, around, 7)).toBe(true);
  });

  it('does not keep the player from calling over a song which the sound being off silences', () => {
    const { herd, around, chorus } = scene('humpback', 'humpback', 5000);
    singOut(chorus, herd, around, 7);
    herd.time += 3;
    muteChorus(chorus, true);
    expect(callOut(chorus, herd, around, 7)).toBe(true);
    herd.time += 60;
    expect(singOut(chorus, herd, around, 7)).toBe(true);
    herd.time += 3;
    expect(callOut(chorus, herd, around, 7)).toBe(true);
    muteChorus(chorus, false);
    herd.time += 60;
    singOut(chorus, herd, around, 7);
    herd.time += 3;
    expect(callOut(chorus, herd, around, 7)).toBe(false);
  });

  it('has no song from the other species', () => {
    const { herd, around, chorus } = scene('orca', 'blue', 300);
    expect(listen(chorus, herd, around, 1800).some((s) => s.kind === 'song')).toBe(false);
  });

  it('is not answered by a pod which is fading away', () => {
    const { herd, around, chorus, pod } = scene('orca', 'blue', 300);
    const whales = pod.whales.map((w) => ({
      ...w,
      id: w.id + 1000,
      position: { ...w.position },
      individual: { ...w.individual, pattern: w.individual.pattern / 2 },
    }));
    const fading = { ...pod, whales, leaving: true };
    herd.pods.push(fading);
    const heard = listen(chorus, herd, around, 900);
    expect(heard.length).toBeGreaterThan(3);
    const silent = new Set(whales.map((w) => Math.floor(w.individual.pattern * 2 ** 30)));
    const active = new Set(pod.whales.map((w) => Math.floor(w.individual.pattern * 2 ** 30)));
    expect(heard.filter((s) => silent.has(s.seed) && !active.has(s.seed))).toEqual([]);
    expect(chorus.rings.every((r) => r.kind !== 'distant' || whales.every((w) => w.position !== r.follow))).toBe(true);
  });

  it('has one of a pod call once when it takes the player in, without drawing the pod', () => {
    const { herd, around, chorus, pod } = scene('orca', 'orca', 60);
    chorus.turns.set(pod, Infinity);
    expect(listen(chorus, herd, around, 5)).toEqual([]);
    pod.company = { slot: { x: 0, y: 0, z: 0 }, strayed: 0 };
    const heard = listen(chorus, herd, around, 20);
    expect(heard.map((s) => s.kind)).toEqual(['reply']);
    expect(chorus.rings.some((r) => r.kind === 'reply')).toBe(true);
    expect(pod.drawnUntil).toBeLessThanOrEqual(herd.time);
  });

  it('answers a long song of the player with songs from humpbacks within hearing', () => {
    const { herd, around, chorus, pod } = scene('humpback', 'humpback', 900);
    chorus.turns.set(pod, Infinity);
    expect(singOut(chorus, herd, around, 7)).toBe(true);
    expect(chorus.sounds).toEqual([expect.objectContaining({ kind: 'song', species: 'humpback', follow: around.player })]);
    chorus.sounds.length = 0;
    expect(singOut(chorus, herd, around, 7)).toBe(false);
    const heard = listen(chorus, herd, around, 30);
    expect(heard.map((s) => s.kind)).toEqual(['song']);
    expect(pod.drawnUntil).toBeGreaterThan(herd.time);
  });

  it('gets no song back from humpbacks out of hearing', () => {
    const { herd, around, chorus, pod } = scene('humpback', 'humpback', VOICES.humpback.range + 300);
    chorus.turns.set(pod, Infinity);
    singOut(chorus, herd, around, 7);
    chorus.sounds.length = 0;
    expect(listen(chorus, herd, around, 30)).toEqual([]);
  });

  it('still answers a call made while a song is awaited', () => {
    const { herd, around, chorus, pod } = scene('humpback', 'humpback', 900);
    chorus.turns.set(pod, Infinity);
    singOut(chorus, herd, around, 7);
    herd.time += LONGEST_SONG;
    callOut(chorus, herd, around, 7);
    expect(chorus.pending.map((p) => p.kind)).toContain('reply');
  });

  it('is answered by the nearest pods first', () => {
    const { herd, around, chorus, pod } = scene('humpback', 'humpback', 300);
    const moved = (by: number) => ({
      ...pod,
      position: { ...pod.position, x: pod.position.x + by },
      whales: pod.whales.map((w) => ({ ...w, position: { ...w.position, x: w.position.x + by } })),
    });
    const far = [900, 800, 700, 600].map(moved);
    herd.pods = [...far, pod];
    singOut(chorus, herd, around, 7);
    expect(chorus.pending.map((p) => p.pod)).toContain(pod);
  });
});

