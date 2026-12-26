import type { GetStorage } from '../i18n/language';
import { STYLES, type StyleId } from '../render/style';
import { clamp } from '../sim/math';
import { MAX_SPEED, parseHour } from '../sim/time';
import { WEATHER_KINDS } from '../sim/weather';

/** これより遠いと雲のます目の番号を数えられなくなる */
const MAX_COORDINATE = 1e7;

export function parseOptions(search: string) {
  const params = new URLSearchParams(search);
  const debug = params.has('debug');
  const number = (name: string) => {
    const text = debug ? params.get(name) : null;
    return text && Number.isFinite(Number(text)) ? Number(text) : null;
  };
  const at = debug ? params.get('at')?.split(',').map(Number) : undefined;
  const speed = number('speed');
  const weather = params.get('weather');
  return {
    debug,
    weather: ([...WEATHER_KINDS, 'auto', 'rainbow'] as const).find((kind) => kind === weather) ?? null,
    aurora: debug && params.has('aurora'),
    style: STYLES[Number(params.get('style') ?? 0)] ?? ('pictureBook' as StyleId),
    hour: debug ? parseHour(params.get('time') ?? '') : null,
    speed: speed !== null && speed >= 0 ? Math.min(speed, MAX_SPEED) : null,
    /** 開始位置 (x, 高さ, z) と向き */
    at:
      at?.length === 3 && at.every(Number.isFinite)
        ? {
            x: clamp(at[0]!, -MAX_COORDINATE, MAX_COORDINATE),
            y: clamp(at[1]!, 0, MAX_COORDINATE),
            z: clamp(at[2]!, -MAX_COORDINATE, MAX_COORDINATE),
          }
        : null,
    yaw: number('yaw'),
    pitch: number('pitch'),
  };
}

/** 描画の間隔 (ミリ秒)。CPU で描く画面テストで、1 コマに 0.5 秒かかる描画がゲームの進みを止めないように間引く */
export function loadDrawInterval(storage: GetStorage): number {
  try {
    return Number(storage().getItem('whales.debug.drawInterval')) || 0;
  } catch {
    return 0;
  }
}

/** 画面テストは ?debug を付けずに開くことがあるので、保存した値でもシェーダーの失敗を調べる */
export function loadShaderCheck(storage: GetStorage): boolean {
  try {
    return storage().getItem('whales.debug.shaderCheck') !== null;
  } catch {
    return false;
  }
}

/** 描画を間引く画面テストでは、ほかの画風の先回りの用意が進行を止めるので切る */
export function loadPrewarm(storage: GetStorage, drawInterval: number): boolean {
  try {
    const stored = storage().getItem('whales.debug.prewarm');
    if (stored !== null) return stored === '1';
  } catch {}
  return !drawInterval;
}
