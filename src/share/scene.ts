import { STYLES, type StyleId } from '../render/style';
import { CEILING } from '../sim/flight';
import { wrapAngle } from '../sim/math';
import { MAX_SEED } from '../whale/choice';
import { isSpeciesId, type SpeciesId } from '../whale/species';
import { PARAM } from './param';

/** URL で共有する景色 */
export interface Scene {
  /** 地形のシード */
  world: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  hour: number;
  style: StyleId;
  species: SpeciesId;
  /** 個体のシード */
  seed: number;
}

export { PARAM };
export const MAX_WORLD = 999_999;
/** 並びや単位を変えたら上げる。古い URL は普通の始まり方になる */
const VERSION = '1';
const MAX_COORDINATE = 1e7;

export function encodeScene(scene: Scene): string {
  const minutes = Math.round(scene.hour * 60) % 1440;
  return [
    VERSION,
    scene.world,
    Math.round(scene.x),
    Math.round(scene.y),
    Math.round(scene.z),
    Math.round((wrapAngle(scene.yaw) * 180) / Math.PI),
    minutes,
    STYLES.indexOf(scene.style),
    scene.species,
    scene.seed,
  ].join('.');
}

const integer = (text: string, min: number, max: number) => {
  const value = /^-?\d+$/.test(text) ? Number(text) : NaN;
  return value >= min && value <= max ? value : null;
};

export function decodeScene(text: string | null): Scene | null {
  const parts = text?.split('.') ?? [];
  if (parts.length !== 10 || parts[0] !== VERSION) return null;
  const [, worldText, xText, yText, zText, yawText, minutesText, styleText, species, seedText] = parts as string[];
  const world = integer(worldText!, 0, MAX_WORLD);
  const x = integer(xText!, -MAX_COORDINATE, MAX_COORDINATE);
  const y = integer(yText!, -1000, CEILING);
  const z = integer(zText!, -MAX_COORDINATE, MAX_COORDINATE);
  const yaw = integer(yawText!, -180, 180);
  const minutes = integer(minutesText!, 0, 1439);
  const style = STYLES[integer(styleText!, 0, STYLES.length - 1) ?? -1];
  const seed = integer(seedText!, 0, MAX_SEED);
  if (world === null || x === null || y === null || z === null || yaw === null) return null;
  if (minutes === null || !style || seed === null || !isSpeciesId(species)) return null;
  return { world, x, y, z, yaw: (yaw * Math.PI) / 180, hour: minutes / 60, style, species, seed };
}

export function sharedUrl(href: string, scene: Scene): string {
  const url = new URL(href);
  url.hash = '';
  url.search = `?${PARAM}=${encodeScene(scene)}`;
  return url.href;
}

/** 共有された景色を開いた後に何か選び直したら、再読み込みで選び直す前に戻らない URL にする。地形は変えない */
export function keptUrl(href: string, world: number): string {
  const url = new URL(href);
  url.searchParams.delete(PARAM);
  url.searchParams.set('world', String(world));
  return url.href;
}

/** 別の世界を読み込むための URL。地形や景色を固定する引数を外す */
export function worldUrl(href: string): string {
  const url = new URL(href);
  url.hash = '';
  url.searchParams.delete(PARAM);
  url.searchParams.delete('world');
  return url.href;
}
