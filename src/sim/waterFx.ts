import { clamp } from './math';

/** 水面を横切ったかを調べるクジラ。位置はワールド座標 */
export interface Body {
  id: number;
  x: number;
  y: number;
  z: number;
  /** 上下の速さ */
  vy: number;
  length: number;
  yaw: number;
  pitch: number;
  speed: number;
  /** 体の濃さ。現れる途中と消える途中は 1 より小さい */
  opacity?: number;
}

/** 体が水面を横切っている場所。水の盛り上がりを描く */
export interface Crossing {
  id: number;
  x: number;
  z: number;
  yaw: number;
  /** 水面の切り口の、体の向きと横の半径 */
  long: number;
  wide: number;
  /** 0〜1。速く動くほど泡立つ */
  churn: number;
  opacity: number;
}

export type SplashKind = 'enter' | 'exit' | 'drip';

export interface Splash {
  kind: SplashKind;
  x: number;
  /** 水面のしぶきは 0、滴は体の高さ */
  y: number;
  z: number;
  /** しぶきを上げた体の向き */
  yaw: number;
  /** しぶきを上げた体の長さ */
  size: number;
  /** 0〜1 */
  strength: number;
  /** 起きた時刻。負なら空き */
  start: number;
  seed: number;
}

export interface SplashEvent {
  id: number;
  kind: 'enter' | 'exit';
  strength: number;
  x: number;
  z: number;
}

/** しぶきと波紋が消えるまでの秒数 */
export const SPLASH_LIFE = 6;
const POOL = 48;
/** 水面をかすめている間に繰り返さないための間隔 */
const REPEAT = 0.8;
const DRIP_SECONDS = 4;
const DRIP_INTERVAL = 0.25;
/** 体の太さの半径。体長との比 */
const GIRTH = 0.1;
const LEVEL_SLOPE = 0.1;

export function surfaceCrossing(body: Body): Crossing | null {
  const radius = body.length * GIRTH;
  const half = body.length / 2;
  const slope = Math.sin(body.pitch);
  const reach = Math.abs(slope) * half + radius;
  if (Math.abs(body.y) >= reach) return null;
  // -y / slope は水平の前後で符号ごと跳ぶので、水平に近づくと 0 へ寄せる
  const along = clamp((-body.y * slope) / (slope ** 2 + LEVEL_SLOPE ** 2), -half, half);
  const forward = along * Math.cos(body.pitch);
  return {
    id: body.id,
    x: body.x + Math.cos(body.yaw) * forward,
    z: body.z + Math.sin(body.yaw) * forward,
    yaw: body.yaw,
    long: clamp(radius / Math.max(Math.abs(slope), 0.01), radius, body.length * 0.35),
    wide: radius,
    churn: clamp(body.speed / 20, 0.15, 1),
    opacity: (1 - (body.y / reach) ** 2) * (body.opacity ?? 1),
  };
}

interface Track {
  y: number;
  lastSplash: number;
  dripUntil: number;
  nextDrip: number;
  seen: number;
}

export interface WaterFx {
  /** 使い回す枠 */
  splashes: Splash[];
  /** 毎ステップ作り直す */
  collars: Crossing[];
  time: number;
  tracks: Map<number, Track>;
  next: number;
}

export const createWaterFx = (): WaterFx => ({
  splashes: Array.from({ length: POOL }, () => ({
    kind: 'enter' as SplashKind,
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    size: 0,
    strength: 0,
    start: -1,
    seed: 0,
  })),
  collars: [],
  time: 0,
  tracks: new Map(),
  next: 0,
});

function emit(fx: WaterFx, kind: SplashKind, body: Pick<Body, 'x' | 'z' | 'length' | 'yaw'>, y: number, strength: number) {
  const slot = fx.splashes[fx.next % POOL];
  Object.assign(slot, { kind, x: body.x, y, z: body.z, yaw: body.yaw, size: body.length, strength, start: fx.time, seed: fx.next % 997 });
  fx.next++;
}

/** 水面の上に出た尾びれから落ちる滴。span は尾びれの幅 */
export function dripFrom(fx: WaterFx, x: number, y: number, z: number, span: number): void {
  emit(fx, 'drip', { x, z, length: span, yaw: 0 }, y, 1);
}

export function stepWaterFx(fx: WaterFx, bodies: Iterable<Body>, dt: number): SplashEvent[] {
  fx.time += dt;
  const events: SplashEvent[] = [];
  fx.collars.length = 0;
  for (const body of bodies) {
    const crossing = surfaceCrossing(body);
    if (crossing) fx.collars.push(crossing);
    let track = fx.tracks.get(body.id);
    if (!track) {
      fx.tracks.set(body.id, (track = { y: body.y, lastSplash: -Infinity, dripUntil: 0, nextDrip: 0, seen: 0 }));
    }
    const kind = track.y >= 0 && body.y < 0 ? 'enter' : track.y < 0 && body.y >= 0 ? 'exit' : null;
    track.y = body.y;
    track.seen = fx.time;
    if (kind && fx.time - track.lastSplash >= REPEAT) {
      track.lastSplash = fx.time;
      const strength = clamp(Math.abs(body.vy) / 16, 0.08, 1);
      emit(fx, kind, body, 0, strength);
      events.push({ id: body.id, kind, strength, x: body.x, z: body.z });
      track.dripUntil = kind === 'exit' && strength > 0.2 ? fx.time + DRIP_SECONDS : 0;
      track.nextDrip = fx.time + DRIP_INTERVAL;
    }
    if (fx.time < track.dripUntil && fx.time >= track.nextDrip && body.y > 0) {
      track.nextDrip = fx.time + DRIP_INTERVAL;
      emit(fx, 'drip', body, body.y, (track.dripUntil - fx.time) / DRIP_SECONDS);
    }
  }
  for (const [id, track] of fx.tracks) if (track.seen !== fx.time) fx.tracks.delete(id);
  for (const splash of fx.splashes) if (splash.start >= 0 && fx.time - splash.start > SPLASH_LIFE) splash.start = -1;
  return events;
}
