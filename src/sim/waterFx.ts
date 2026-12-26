import { clamp, smoothstep } from './math';
import { bodyExtent, CALM_SPEED, domeOf, GIRTH, girthAt, passageOf, type Dome, type Passage } from './passage';
import { FOOTPRINT_LIFE, RETIRE_SECONDS, visibility, type Footprint } from './seaReaction';
import { splashShape } from './spray';
import { dragAt } from './flight';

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
  /** 鼻先の上に張り出す頭の高さ。体長との比 */
  brow?: number;
  /** 水の抵抗を受ける体だけが持つ。0〜1 のダッシュの勢い */
  dash?: number;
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
  /** 0〜1。上へ抜けていく体ほど、際の水が引き上げられる */
  lift: number;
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
  /** 体が水面を通り抜ける秒数。水はこの間、続けて上がる */
  span: number;
  /** 通り抜ける間に、水面を切る場所が動く量。x, z はその中ほど */
  dx: number;
  dz: number;
  /** 頭から通るか */
  headFirst: boolean;
  /** 体が途中で引き返した秒。これより後に生まれるはずの水は飛ばさない */
  stop: number;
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
/** 海面に残る跡のうち、着水と飛び出しの枠と、引き波の枠 */
const SPLASH_MARKS = 6;
const WAKE_MARKS = 10;
/** 引き波の跡を置く間隔。体長との比 */
const WAKE_SPACING = 0.6;
/** プレイヤーからこれより遠い跡は、画面でほとんど見えないので置かない */
const MARK_RANGE = 800;
/** これより濃く残る跡は、遠くの新しい跡には譲らない */
const MARK_KEEP = 0.3;
/** これより遅い体は泡を引かない (m/s) */
const WAKE_SPEED = 4;
/** 水面をかすめている間に繰り返さないための間隔 */
const REPEAT = 0.8;
/** 水面に浮いて上下する体が、出入りの音と波を交互に立て続けないための間隔 */
const CALM_REPEAT = 3;
/** 引き返していない体の stop。シェーダーの float にそのまま渡せる大きさにする */
const NEVER = 1000;
const DRIP_SECONDS = 4;
const DRIP_INTERVAL = 0.25;
/** 体の水が現れる秒数と、水に沈んで消える秒数 */
const WET_RISE = 0.25;
const WET_SINK = 0.25;
/** 同時に水を流せる体の数 */
export const WET_BODIES = 2;
const LEVEL_SLOPE = 0.1;

export function surfaceCrossing(body: Body): Crossing | null {
  const radius = body.length * GIRTH;
  const half = body.length / 2;
  const slope = Math.sin(body.pitch);
  const extent = bodyExtent(body);
  const reach = body.y >= 0 ? extent.bottom : extent.top;
  if (Math.abs(body.y) >= reach) return null;
  // -y / slope は水平の前後で符号ごと跳ぶので、水平に近づくと 0 へ寄せる
  const along = clamp((-body.y * slope) / (slope ** 2 + LEVEL_SLOPE ** 2), -half, half);
  const forward = along * Math.cos(body.pitch);
  const girth = 1 - (1 - girthAt(0.5 - along / body.length)) * Math.abs(slope);
  return {
    id: body.id,
    x: body.x + Math.cos(body.yaw) * forward,
    z: body.z + Math.sin(body.yaw) * forward,
    yaw: body.yaw,
    long: clamp(radius / Math.max(Math.abs(slope), 0.01), radius, body.length * 0.35) * girth,
    wide: radius * girth,
    churn: clamp(body.speed / 20, 0.15, 1),
    opacity: (1 - (body.y / reach) ** 2) * (body.opacity ?? 1),
    lift: smoothstep((body.vy - 1.5) / 10),
  };
}

interface Track {
  y: number;
  /** 体のいちばん高い所と低い所 */
  top: number;
  bottom: number;
  /** 水しぶきと音を出し終えた向き。体が戻るまで繰り返さない */
  passed: 'enter' | 'exit' | null;
  /** 弾けずに始まった */
  quiet: boolean;
  /** 体の中心がまだ水面を越えていないしぶき */
  pending: { splash: Splash; seed: number; kind: 'enter' | 'exit' } | null;
  lastSplash: number;
  lastBurst: number;
  dripUntil: number;
  nextDrip: number;
  seen: number;
  x: number;
  z: number;
  /** 最後に引き波の跡を置いた場所 */
  wakeX: number;
  wakeZ: number;
  velocity: { vx: number; vy: number; vz: number };
  /** 飛び出した時刻 */
  leftAt: number;
  /** 体の水の濡れ具合と、現れ具合 */
  amount: number;
  show: number;
}

/** 水から出て、濡れて水が流れ落ちている体 */
export interface WetBody {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  pitch: number;
  length: number;
  /** 0〜1。飛び出してから時間が経つほど減る */
  amount: number;
  /** 0〜1。飛び出した直後と沈んだ直後に、短い時間で変わる */
  show: number;
  /** 飛び出してからの秒数 */
  since: number;
}

export interface WaterFx {
  /** 使い回す枠 */
  splashes: Splash[];
  /** 毎ステップ作り直す */
  collars: Crossing[];
  /** 毎ステップ作り直す */
  domes: Dome[];
  wet: WetBody[];
  time: number;
  tracks: Map<number, Track>;
  next: number;
  /** 前の SPLASH_MARKS 個は着水と飛び出し、残りは引き波 */
  footprints: Footprint[];
  /** 跡の遠さを測る場所。stepWaterFx に渡す最初の体 (プレイヤー) */
  viewer: { x: number; z: number };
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
    stop: NEVER,
    span: 0,
    dx: 0,
    dz: 0,
    headFirst: true,
  })),
  collars: [],
  domes: [],
  wet: [],
  time: 0,
  tracks: new Map(),
  next: 0,
  footprints: Array.from({ length: SPLASH_MARKS + WAKE_MARKS }, () => ({ x: 0, z: 0, yaw: 0, radius: 0, strength: 0, start: -1, wave: false, retired: Infinity })),
  viewer: { x: 0, z: 0 },
});

type Emitter = Pick<Body, 'length' | 'yaw'> & Passage;

function emit(fx: WaterFx, kind: SplashKind, { x, z, dx, dz, span, headFirst, yaw, length }: Emitter, y: number, strength: number) {
  const slot = fx.splashes[fx.next % POOL];
  Object.assign(slot, { kind, x, y, z, dx, dz, span, headFirst, yaw, size: length, strength, start: fx.time, seed: fx.next % 997, stop: NEVER });
  fx.next++;
  if (kind === 'drip') return slot;
  const { radius } = splashShape(slot);
  mark(fx, 0, SPLASH_MARKS, { x, z, yaw, radius, strength, start: fx.time, wave: true });
  return slot;
}

const still = (x: number, z: number) => ({ x, z, dx: 0, dz: 0, span: 0, headFirst: true });

/** from 番目から count 個の枠へ跡を置き、次の跡のために 1 枠を薄くし始める */
function mark(fx: WaterFx, from: number, count: number, print: Omit<Footprint, 'retired'>) {
  const far = (f: { x: number; z: number }) => Math.hypot(f.x - fx.viewer.x, f.z - fx.viewer.z);
  if (far(print) > MARK_RANGE) return;
  const slots = fx.footprints.slice(from, from + count);
  let slot = slots.find((f) => f.start < 0);
  if (!slot) {
    slot = slots.reduce((a, b) => (b.retired < a.retired ? b : a));
    if (visibility(slot, fx.time) > MARK_KEEP && far(print) > far(slot)) return;
  }
  Object.assign(slot, print, { retired: Infinity });
  if (slots.some((f) => f.start < 0 || f.retired !== Infinity)) return;
  const others = slots.filter((f) => f !== slot);
  const thinnest = Math.min(...others.map((f) => visibility(f, fx.time)));
  others.filter((f) => visibility(f, fx.time) <= thinnest + 0.05).reduce((a, b) => (far(b) > far(a) ? b : a)).retired = fx.time;
}

function wake(fx: WaterFx, track: Track, body: Body, crossing: Crossing) {
  if (body.speed < WAKE_SPEED || Math.hypot(crossing.x - track.wakeX, crossing.z - track.wakeZ) < body.length * WAKE_SPACING) return;
  track.wakeX = crossing.x;
  track.wakeZ = crossing.z;
  mark(fx, SPLASH_MARKS, WAKE_MARKS, {
    x: crossing.x,
    z: crossing.z,
    yaw: crossing.yaw,
    radius: body.length * 0.16,
    strength: crossing.churn * crossing.opacity * 0.4,
    start: fx.time,
    wave: false,
  });
}

/** 水面の上に出た尾びれから落ちる滴。span は尾びれの幅 */
export function dripFrom(fx: WaterFx, x: number, y: number, z: number, span: number): void {
  emit(fx, 'drip', { ...still(x, z), length: span, yaw: 0 }, y, 1);
}

export function stepWaterFx(fx: WaterFx, bodies: Iterable<Body>, dt: number): SplashEvent[] {
  fx.time += dt;
  const events: SplashEvent[] = [];
  fx.collars.length = 0;
  fx.wet.length = 0;
  fx.domes.length = 0;
  let first = true;
  for (const body of bodies) {
    if (first) fx.viewer = { x: body.x, z: body.z };
    first = false;
    const crossing = surfaceCrossing(body);
    if (crossing) fx.collars.push(crossing);
    let track = fx.tracks.get(body.id);
    if (!track) {
      track = {
        y: body.y,
        top: body.y + bodyExtent(body).top,
        bottom: body.y - bodyExtent(body).bottom,
        passed: null,
        quiet: false,
        pending: null,
        lastSplash: -Infinity,
        lastBurst: -Infinity,
        dripUntil: 0,
        nextDrip: 0,
        seen: 0,
        x: body.x,
        z: body.z,
        wakeX: Infinity,
        wakeZ: Infinity,
        velocity: { vx: 0, vy: 0, vz: 0 },
        leftAt: 0,
        amount: 0,
        show: 0,
      };
      fx.tracks.set(body.id, track);
    }
    if (crossing) wake(fx, track, body, crossing);
    const extent = bodyExtent(body);
    const top = body.y + extent.top;
    const bottom = body.y - extent.bottom;
    const centre = track.y >= 0 && body.y < 0 ? 'enter' : track.y < 0 && body.y >= 0 ? 'exit' : null;
    // 体の中心を待たずに、先の端が触れた時に始める
    const leading =
      body.vy > 0 && body.y < 0 && track.top < 0 && top >= 0
        ? 'exit'
        : body.vy < 0 && body.y >= 0 && track.bottom >= 0 && bottom < 0
          ? 'enter'
          : null;
    // 鼻先が出る時はまだ水の抵抗で遅く、中心が出る頃には速くなるので、弾けるかと強さは抵抗が抜けた後の速さで決める
    const vy = leading === 'exit' && body.dash !== undefined ? (body.vy * dragAt(0, body.dash)) / dragAt(body.y, body.dash) : body.vy;
    const calm = Math.abs(vy) < CALM_SPEED;
    // 端がゆっくり触れた後で勢いがついたら、中心が越える時に弾ける
    const kind = leading ?? (centre !== track.passed || (track.quiet && !calm) ? centre : null);
    if (centre === 'enter') track.dripUntil = 0;
    if (dt > 0) track.velocity = { vx: (body.x - track.x) / dt, vy: (body.y - track.y) / dt, vz: (body.z - track.z) / dt };
    track.x = body.x;
    track.z = body.z;
    track.y = body.y;
    track.top = top;
    track.bottom = bottom;
    track.seen = fx.time;
    track.passed = leading ?? centre ?? track.passed;
    if ((track.passed === 'exit' && top < 0) || (track.passed === 'enter' && bottom >= 0)) track.passed = null;
    const dome = domeOf(body, track.velocity);
    if (dome) fx.domes.push(dome);
    const pending = track.pending;
    if (pending && centre === pending.kind) track.pending = null;
    else if (pending && body.vy * (pending.kind === 'exit' ? 1 : -1) < 0.5) {
      if (pending.splash.seed === pending.seed) pending.splash.stop = fx.time - pending.splash.start;
      // 水面で止まった体は、次に中心が勢いよく越える時にまた弾ける
      track.quiet = true;
      track.pending = null;
    }
    // 音を省いた静かな端触れの後も、勢いがつけば中心で弾ける
    if (leading) track.quiet = true;
    // 弾ける間隔は、静かな音からではなく前に弾けた時から測る
    if (kind && (calm ? fx.time - track.lastSplash >= CALM_REPEAT : fx.time - track.lastBurst >= REPEAT)) {
      track.quiet = calm;
      if (!calm) track.lastBurst = fx.time;
      track.lastSplash = fx.time;
      // 立てた体は水を切って入るので、横向きより水を押しのけない。出るときは体が水を持ち上げる
      const cleave = kind === 'enter' ? 1.2 - 0.4 * Math.abs(Math.sin(body.pitch)) : 1.15;
      const strength = clamp((Math.abs(vy) / 16) * cleave, 0.08, 1);
      const passage = passageOf(body, kind, track.velocity, !leading);
      if (!calm) {
        const splash = emit(fx, kind, { ...passage, length: body.length, yaw: body.yaw }, 0, strength);
        if (leading) track.pending = { splash, seed: splash.seed, kind };
      } else mark(fx, 0, SPLASH_MARKS, { x: passage.x, z: passage.z, yaw: body.yaw, radius: body.length * 0.1, strength: 0.05, start: fx.time, wave: true });
      events.push({ id: body.id, kind, strength, x: passage.x, z: passage.z });
      // 入る体は、中心が越えるまで胴の大半が水の上にあって、水が流れ続ける
      if (kind === 'exit' || !leading) track.dripUntil = kind === 'exit' && !calm && strength > 0.2 ? fx.time + DRIP_SECONDS : 0;
      track.nextDrip = fx.time + DRIP_INTERVAL;
      if (kind === 'exit' && track.dripUntil > 0) track.leftAt = fx.time;
    }
    if (fx.time < track.dripUntil && fx.time >= track.nextDrip && body.y > 0) {
      track.nextDrip = fx.time + DRIP_INTERVAL;
      emit(fx, 'drip', { ...still(body.x, body.z), length: body.length, yaw: body.yaw }, body.y, (track.dripUntil - fx.time) / DRIP_SECONDS);
    }
    // 水から出た所からは、体の中心が出る前から水が流れ落ちる
    const wet = fx.time < track.dripUntil && (body.y > 0 || (track.passed === 'exit' && top > 0));
    if (wet) track.amount = (track.dripUntil - fx.time) / DRIP_SECONDS;
    // 空きを待つ体は現れないでいて、空いてから徐々に現れる
    const room = track.show > 0 || [...fx.tracks.values()].filter((t) => t.show > 0).length < WET_BODIES;
    track.show = clamp(track.show + (!wet ? -dt / WET_SINK : room ? dt / WET_RISE : 0), 0, 1);
    if (track.show > 0) {
      const { x, y, z, yaw, pitch, length } = body;
      fx.wet.push({ x, y, z, yaw, pitch, length, ...track.velocity, amount: track.amount, show: track.show, since: fx.time - track.leftAt });
    }
  }
  for (const [id, track] of fx.tracks) if (track.seen !== fx.time) fx.tracks.delete(id);
  for (const splash of fx.splashes) if (splash.start >= 0 && fx.time - splash.start > SPLASH_LIFE + splash.span) splash.start = -1;
  for (const f of fx.footprints) {
    if (f.start >= 0 && (fx.time - f.start > FOOTPRINT_LIFE || fx.time - f.retired >= RETIRE_SECONDS)) f.start = -1;
  }
  return events;
}
