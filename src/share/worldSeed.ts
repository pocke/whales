import type { GetStorage } from '../i18n/language';
import { MAX_WORLD } from './scene';

const KEY = 'whales.world';
const FIRST_WORLD = 1;

/** URL で共有できるシードだけを受け付ける */
const seedOf = (text: string | null) =>
  text && /^\d+$/.test(text) && Number(text) <= MAX_WORLD ? Number(text) : null;

/** 地形のシード。共有された景色、`?world=`、選び直して保存した値の順に優先する */
export function loadWorld(storage: GetStorage, query: URLSearchParams, shared: number | null): number {
  if (shared !== null) return shared;
  const asked = seedOf(query.get('world'));
  if (asked !== null) return asked;
  try {
    return seedOf(storage().getItem(KEY)) ?? FIRST_WORLD;
  } catch {
    return FIRST_WORLD;
  }
}

export function saveWorld(storage: GetStorage, world: number): boolean {
  try {
    storage().setItem(KEY, String(world));
    return true;
  } catch {
    return false;
  }
}

export function pickWorld(current: number, random: () => number = Math.random): number {
  const picked = Math.floor(random() * MAX_WORLD);
  return picked >= current ? picked + 1 : picked;
}
