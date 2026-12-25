import type { GetStorage } from '../i18n/language';
import { MAX_WORLD } from './scene';

const KEY = 'whales.world';
const FIRST_WORLD = 1;

/** 地形のシード。共有された景色、`?world=`、選び直して保存した値の順に優先する */
export function loadWorld(storage: GetStorage, query: URLSearchParams, shared: number | null): number {
  if (shared !== null) return shared;
  if (query.has('world')) return Number(query.get('world'));
  try {
    const text = storage().getItem(KEY) ?? '';
    return /^\d+$/.test(text) && Number(text) <= MAX_WORLD ? Number(text) : FIRST_WORLD;
  } catch {
    return FIRST_WORLD;
  }
}

export function saveWorld(storage: GetStorage, world: number): void {
  try {
    storage().setItem(KEY, String(world));
  } catch {}
}

export function pickWorld(current: number, random: () => number = Math.random): number {
  const picked = Math.floor(random() * MAX_WORLD);
  return picked >= current ? picked + 1 : picked;
}
