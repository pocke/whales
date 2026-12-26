import { createKick, kickPulse, kickSwing, stepTailBeat, type Kick } from './kick';
import { approach, clamp, smoothstep } from './math';
import { BREACH_PITCH, BREACH_VERTICAL, clearanceOver, immersion, LEAP_GRAVITY, overGround, WATER_DRAG } from './water';

export const MIN_SPEED = 6;
export const CRUISE_SPEED = 14;
export const MAX_SPEED = 28;
/** 空でのダッシュの速さ */
export const DASH_SPEED = 80;
export const IDLE_DELAY = 10;
export const MAX_DT = 0.1;
export const PITCH_LIMIT = Math.PI / 3;
export const FLOOR_CLEARANCE = 12;
export const CEILING = 2200;

/** ダッシュが乗るまでと抜けるまでの時定数 (秒) */
const DASH_RISE = 0.35;
const DASH_FALL = 0.5;
/** ダッシュの速さに乗る時定数 (秒) */
const DASH_SPEED_RISE = 0.4;
/** ダッシュ中の水の抵抗。80m/s が水中で 60m/s になる */
const DASH_WATER_DRAG = 0.75;
/** 跳ねる高さに数える上昇の速さの上限。ダッシュでないときの最も速い上昇 (W と上昇、約 30m/s) には掛からない */
const LEAP_VERTICAL_LIMIT = 31;
const TURN_RATE = 0.6;
const CLIMB_RATE = 8;
const MAX_YAW_LEAD = 1.4;
const YAW_TAU = 0.7;
const PITCH_TAU = 0.7;
const LEAP_PITCH_TAU = 0.15;
const LANDING_TAU = 0.35;
const FLOOR_SOFT_ZONE = 40;
const CEILING_SOFT_ZONE = 100;
/** この距離だけ先の地面を見て、届く前に越えられる速さで浮き始める */
const LOOK_AHEAD = [10, 30, 60, 100, 160, 240, 340, 460];
/** 海へ潜る間は、この距離より先の陸は避けない。先まで見ると、岸を向いただけで潜れなくなる */
const DIVING_LOOK_AHEAD = 100;
const HARD_CLEARANCE = 4;
/** 跳ねる弧を先に調べる刻み (秒) */
const ARC_STEP = 0.1;
/** 粗い刻みで陸に当たると出たときに、調べ直す刻み (秒) */
const ARC_FINE_STEP = 1 / 60;
/** 跳ねる弧が陸に潜ってもよい深さ (m) */
const ARC_GRAZE = 2;
/** 陸へ落ちる弧のブレーキの減速度、着くときに残す下向きの速さ、ブレーキを掛けるときの減速度の上限 */
const BRAKE = 80;
const TOUCHDOWN_SPEED = 3;
const BRAKE_LIMIT = 150;
/** 上り斜面は先の地面に合わせてブレーキを掛けるので、この秒数だけ先まで見る */
const BRAKE_AHEAD = [0, 0.2, 0.4];
/** 泳ぎに戻るコマの浮き上がりを打ち消すのは、下向きの速さがこれより小さいとき。ブレーキを掛けた弧は TOUCHDOWN_SPEED より少し速く着く */
const SOFT_FALL = 2 * TOUCHDOWN_SPEED;
/** 跳ねている間に上を向くか上昇を押していると、上向きの速さがこれを下回った所で空へ泳ぎ出す */
const SWIM_AWAY_SPEED = 3;

/** 入力機器に依存しない操作量。どれも -1〜1 */
export interface Controls {
  /** 正が右 */
  turn: number;
  /** 正が上昇 */
  climb: number;
  /** 正が加速、負が減速 */
  throttle: number;
  /** 正の間はダッシュする */
  dash?: number;
}

export const NO_CONTROLS: Readonly<Controls> = { turn: 0, climb: 0, throttle: 0, dash: 0 };

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/**
 * y が上。yaw = 0 で +x へ進み、yaw が増えると右 (+z 側) へ曲がる。
 * pitch は正が上向き、roll は正が右への傾き。
 */
export interface WhaleState {
  position: Vec3;
  yaw: number;
  pitch: number;
  roll: number;
  yawRate: number;
  speed: number;
  /** ダッシュの効き具合。0〜1 */
  dash: number;
  /** Q / Shift による上下の速度 */
  lift: number;
  /** 行く手の地面を越えるために自動で浮く速度 */
  avoid: number;
  /** 高度の制限をかけた後の、実際の上下の速度 */
  verticalSpeed: number;
  targetYaw: number;
  targetPitch: number;
  idleTime: number;
  swimPhase: number;
  /** ダッシュの出だしに尾を強く打つ動き */
  kick: Kick;
  /** 種ごとの泳ぎの周期の速さ。描く尾の位相は swimPhase にこれを掛ける */
  tempo: number;
  /** 体長。跳ねる高さが変わる */
  bodyLength: number;
  /** 水面から跳ねて、弧を描いている間の速度と、飛び出したときの上向きの速さ。braked は陸の手前でブレーキを掛けた弧で、もうひねらない */
  leap: (Vec3 & { launch: number; braked?: boolean }) | null;
  /** 着水した直後は 1。0 に下がるまで、上下の速さに合わせた頭の上げ下げを抑える */
  landing: number;
}

/** 地面の高さ。海の上では海底を返す (0 以下) */
export type FloorHeight = (x: number, z: number) => number;

export const createWhale = (y = 120): WhaleState => ({
  position: { x: 0, y, z: 0 },
  yaw: 0,
  pitch: 0,
  roll: 0,
  yawRate: 0,
  speed: CRUISE_SPEED,
  dash: 0,
  lift: 0,
  avoid: 0,
  verticalSpeed: 0,
  targetYaw: 0,
  targetPitch: 0,
  idleTime: 0,
  swimPhase: 0,
  kick: createKick(),
  tempo: 1,
  bodyLength: 14,
  leap: null,
  landing: 0,
});

export const forwardVector = (yaw: number, pitch: number): Vec3 => ({
  x: Math.cos(yaw) * Math.cos(pitch),
  y: Math.sin(pitch),
  z: Math.sin(yaw) * Math.cos(pitch),
});

/** 実際の上下の動きが向きとずれる分だけ、頭を上げ下げする */
export const bodyPitch = (whale: WhaleState): number => {
  // 弧の間は速さを更新しないので、上下の速さとの差を傾きに足すと、飛び出した瞬間に頭が跳ね上がる
  return whale.leap ? whale.pitch : clamp(tilted(whale, whale.pitch), -PITCH_LIMIT, PITCH_LIMIT);
};

const tilted = ({ verticalSpeed, speed, landing }: WhaleState, pitch: number) =>
  pitch + (1 - landing) * 0.5 * Math.atan2(verticalSpeed - speed * Math.sin(pitch), speed);

/** 弧を途中で打ち切る。体の傾きと上下の速さは、打ち切る前のまま続く */
export function cutLeap(whale: WhaleState): void {
  if (!whale.leap) return;
  const drawn = whale.pitch;
  whale.leap = null;
  // tilted は pitch について単調に増える
  let low = drawn - Math.PI / 4;
  let high = drawn + Math.PI / 4;
  for (let i = 0; i < 30; i++) {
    const middle = (low + high) / 2;
    if (tilted(whale, middle) < drawn) low = middle;
    else high = middle;
  }
  whale.pitch = low;
}

const speedRatio = (speed: number) => (speed - MIN_SPEED) / (MAX_SPEED - MIN_SPEED);

/** ダッシュの速さでも、巡航の範囲と同じ傾きでは大きくしない */
export const swimAmplitude = (speed: number) =>
  0.8 + 0.35 * Math.min(1, speedRatio(speed)) + 0.35 * clamp(speedRatio(speed) - 1, 0, 1);

export const swimStrength = (whale: WhaleState) => swimAmplitude(whale.speed) * kickSwing(whale.kick);

function limitTarget(whale: WhaleState) {
  whale.targetYaw = clamp(whale.targetYaw, whale.yaw - MAX_YAW_LEAD, whale.yaw + MAX_YAW_LEAD);
  whale.targetPitch = clamp(whale.targetPitch, -PITCH_LIMIT, PITCH_LIMIT);
}

export function applyLook(whale: WhaleState, dYaw: number, dPitch: number): void {
  if (dYaw === 0 && dPitch === 0) return;
  whale.idleTime = 0;
  whale.targetYaw += dYaw;
  whale.targetPitch += dPitch;
  limitTarget(whale);
}

/** wet は 0 で空中、1 で水中 */
function steer({ yaw, targetYaw }: Pick<WhaleState, 'yaw' | 'targetYaw'>, turn: number, dt: number, wet: number) {
  // 目標が等速で動く間の追従を解析解で求める。終点の目標に向かって指数減衰させると dt で結果が変わる
  const turnRate = turn * TURN_RATE * (1 - 0.35 * wet);
  const yawTau = YAW_TAU * (1 + 0.6 * wet);
  const lag = turnRate * yawTau;
  const error = lag + (targetYaw - yaw - lag) * Math.exp(-dt / yawTau);
  const target = targetYaw + turnRate * dt;
  return { yaw: target - error, targetYaw: target };
}

/** 跳ねる条件と同じ傾きで見る。これより高くすると、浅い向きのまま跳んだクジラが海へ戻される */
const aimsUp = (whale: WhaleState, controls: Controls) => controls.climb >= 0 && whale.targetPitch >= BREACH_PITCH;

/** 弧の上向きの速さが rising のときに、空へ泳ぎ出すか */
const swimsAway = (whale: WhaleState, controls: Controls, rising: number) =>
  rising < SWIM_AWAY_SPEED && (controls.climb > 0 || aimsUp(whale, controls));

function nextSpeed(whale: WhaleState, controls: Controls, idleBefore: number, dt: number) {
  const { throttle } = controls;
  const { speed, dash } = whale;
  if ((controls.dash ?? 0) > 0) {
    return approach(speed, DASH_SPEED, dt * kickPulse(whale, whale.tempo), DASH_SPEED_RISE);
  }
  const usual = throttle > 0 ? MAX_SPEED : CRUISE_SPEED;
  if (dash > 0.02 && speed > usual) return approach(speed, usual, dt, DASH_FALL);
  if (throttle > 0) return approach(speed, CRUISE_SPEED + (MAX_SPEED - CRUISE_SPEED) * throttle, dt, 2.5);
  if (throttle < 0) return approach(speed, CRUISE_SPEED + (CRUISE_SPEED - MIN_SPEED) * throttle, dt, 2);
  const active = clamp(IDLE_DELAY - idleBefore, 0, dt);
  return approach(approach(speed, CRUISE_SPEED, active, 3), MIN_SPEED, dt - active, 5);
}

function climbNeeded(whale: WhaleState, yaw: number, speed: number, floor: FloorHeight) {
  let needed = 0;
  const diving =
    (whale.position.y < 0 || whale.targetPitch < -0.05) && floor(whale.position.x, whale.position.z) < 0;
  for (const distance of LOOK_AHEAD) {
    if (diving && distance > DIVING_LOOK_AHEAD * Math.max(1, speed / MAX_SPEED)) break;
    const ground = floor(whale.position.x + Math.cos(yaw) * distance, whale.position.z + Math.sin(yaw) * distance);
    needed = Math.max(needed, ((ground + clearanceOver(ground, FLOOR_CLEARANCE, whale.bodyLength) - whale.position.y) * speed) / distance);
  }
  return needed;
}

/** 高さ y を泳ぐ体の進む速さの、空中に対する割合。dash は 0〜1 */
export const dragAt = (y: number, dash: number) => 1 - (1 - (WATER_DRAG + (DASH_WATER_DRAG - WATER_DRAG) * dash)) * immersion(y);

export function stepWhale(whale: WhaleState, controls: Controls, frameTime: number, floor: FloorHeight): void {
  const dt = Math.min(frameTime, MAX_DT);
  if (dt <= 0) return;

  const idleBefore = whale.idleTime;
  whale.idleTime = controls.turn || controls.climb || controls.throttle || controls.dash ? 0 : idleBefore + dt;
  const speed = Math.max(MIN_SPEED, nextSpeed(whale, controls, idleBefore, dt));
  whale.dash = approach(whale.dash, (controls.dash ?? 0) > 0 ? 1 : 0, dt, (controls.dash ?? 0) > 0 ? DASH_RISE : DASH_FALL);
  // 弧の最後のステップで泳ぎに戻すと、弧の上下の速さが残ったまま傾きに足されて、頭が 1 ステップだけ下がる
  const arc = whale.leap;
  const ended = arc !== null && endLeap(whale, arc, controls, floor);
  const leap = ended ? null : arc;
  // 跳ねている間は速くならないので打たない。押したまま着水すると、その時の速さに見合う強さで打つ
  const beat = {
    held: (controls.dash ?? 0) > 0 && !leap,
    shortfall: (DASH_SPEED - whale.speed) / (DASH_SPEED - CRUISE_SPEED),
    tempo: whale.tempo,
    length: whale.bodyLength,
  };
  if (leap) {
    stepTailBeat(whale, { ...beat, usual: 1.2 }, dt);
    stepLeap(whale, leap, controls, dt, floor);
    return;
  }
  const wet = immersion(whale.position.y);
  const drag = dragAt(whale.position.y, whale.dash);

  const { yaw, targetYaw } = steer(whale, controls.turn, dt, wet);
  whale.targetYaw = targetYaw;
  whale.yawRate = (yaw - whale.yaw) / dt;

  const ground = floor(whale.position.x, whale.position.z);
  const floorY = ground + clearanceOver(ground, FLOOR_CLEARANCE, whale.bodyLength);
  const softZone = overGround(ground, FLOOR_SOFT_ZONE, Math.min(16, whale.bodyLength * 1.2));
  const height = whale.position.y - floorY;
  if (whale.idleTime > IDLE_DELAY) whale.targetPitch = approach(whale.targetPitch, 0, dt, 6);
  const headroom = CEILING - whale.position.y;
  // 上下の速度だけを絞って向きを残すと、水平の速さが cos(pitch) 倍に落ちるので向きも水平へ戻す
  const towardFloor = height < softZone && whale.targetPitch < 0;
  const towardCeiling = headroom < CEILING_SOFT_ZONE && whale.targetPitch > 0;
  if (towardFloor || towardCeiling) {
    whale.targetPitch = approach(whale.targetPitch, 0, dt, 1.5);
  }
  const pitch = approach(whale.pitch, whale.targetPitch, dt, PITCH_TAU * (1 + 0.5 * wet));
  const climb = controls.climb * CLIMB_RATE;
  const lift = approach(whale.lift, climb, dt, 0.8);

  let vertical = speed * drag * Math.sin(pitch) + lift;
  if (height < softZone) {
    if (vertical < 0) vertical *= smoothstep(height / softZone);
    vertical += 4 * clamp(1 - height / softZone, 0, 2) ** 2;
  }
  if (vertical > 0) vertical *= clamp(headroom / CEILING_SOFT_ZONE, 0, 1);

  // 高度の上限より後に効かせて、高い山でも地面を優先する
  const needed = climbNeeded(whale, yaw, speed * drag, floor);
  // vertical を needed で置き換えると下降中の速度が 1 ステップで消えるので、足りない分を徐々に足す
  const shortfall = needed > 0 ? Math.max(0, needed - vertical) : 0;
  let avoid = approach(whale.avoid, shortfall, dt, shortfall > whale.avoid ? 0.3 : 0.8);
  vertical += avoid;
  // 浮き上がりは一度に掛かるので、弧から戻るコマでは打ち消して、avoid が戻るのに合わせて少しずつ出す。
  // lift に持たせても、地面の近くでは下向きの速さが絞られて消える。速く落ちている弧で打ち消すと、地面へ向かう速さが残って深く沈む
  const landing = arc !== null && arc.y > -SOFT_FALL && whale.position.y > ground + HARD_CLEARANCE;
  if (ended && (arc.y > 0 || landing) && vertical > arc.y) {
    avoid -= vertical - arc.y;
    vertical = arc.y;
  }

  const beforeY = whale.position.y;
  const midYaw = (whale.yaw + yaw) / 2;
  // 上昇・下降の操作や高度の制限が向きの上下成分を打ち消しても、実際の移動は最低速度を下回らせない
  const heading = ((whale.speed + speed) / 2) * drag * Math.cos((whale.pitch + pitch) / 2);
  const horizontal = Math.max(heading, Math.sqrt(Math.max(0, (MIN_SPEED * drag) ** 2 - vertical ** 2))) * dt;
  whale.position.x += Math.cos(midYaw) * horizontal;
  whale.position.z += Math.sin(midYaw) * horizontal;
  // 進んだ先の地面が下から突き抜けてくる場合だけ持ち上げる。初めから地面の下にいるときは、上の制御で浮かせる
  const hard = (g: number) => g + overGround(g, HARD_CLEARANCE, 1.5);
  const clear = beforeY >= hard(ground);
  whale.position.y += vertical * dt;
  if (clear) whale.position.y = Math.max(whale.position.y, hard(floor(whale.position.x, whale.position.z)));

  whale.yaw = yaw;
  whale.pitch = pitch;
  whale.lift = lift;
  whale.avoid = avoid;
  whale.verticalSpeed = vertical;
  whale.speed = speed;
  whale.roll = approach(whale.roll, clamp(whale.yawRate * 0.8, -0.6, 0.6), dt, 0.5);
  whale.landing = approach(whale.landing, 0, dt, LANDING_TAU);
  stepTailBeat(whale, { ...beat, usual: 0.8 + 1.4 * Math.min(1, speedRatio(speed)) + 1.8 * whale.dash }, dt);
  limitTarget(whale);
  if (beforeY < 0 && whale.position.y >= 0 && vertical >= BREACH_VERTICAL && pitch > BREACH_PITCH && ground < 0) launch(whale, controls, floor);
}

/**
 * 弧の途中は地面を避けられないので、頭か胴が陸に当たる跳び方はしない。endLeap が弧を終える所より先は調べない。
 * 曲がるのはいつやめるか分からないので、leap の向きへまっすぐ跳ぶとして調べる
 */
function arcHitsLand(whale: WhaleState, leap: Vec3, controls: Controls, floor: FloorHeight): boolean {
  // 粗い刻みは、地面に近づいて泳ぎに戻る所を飛び越えて、その先で陸に潜ったと出ることがある
  return [ARC_STEP, ARC_FINE_STEP].every((step) => samplesHitLand(whale, leap, controls, floor, step));
}

function samplesHitLand(whale: WhaleState, leap: Vec3, controls: Controls, floor: FloorHeight, step: number): boolean {
  const { position, bodyLength } = whale;
  const forward = Math.hypot(leap.x, leap.z);
  // 着水点も必ず調べる。刻みの手前で打ち切ると、着水点の崖が跳んだ後の調べ直しで初めて見つかる
  const landing = (leap.y + Math.sqrt(Math.max(0, leap.y ** 2 + 2 * LEAP_GRAVITY * position.y))) / LEAP_GRAVITY;
  for (let i = 0; ; i++) {
    const t = Math.min(i * step, landing);
    const height = position.y + leap.y * t - (LEAP_GRAVITY / 2) * t * t;
    const rising = leap.y - LEAP_GRAVITY * t;
    if (swimsAway(whale, controls, rising)) return false;
    for (const ahead of [0, bodyLength / 2]) {
      const at = t + ahead / forward;
      const ground = floor(position.x + leap.x * at, position.z + leap.z * at);
      // 着水する間際に頭が低い浜にかかるくらいは跳ぶ
      if (ground > 0 && ground > height + ARC_GRAZE) return true;
    }
    // 下りで地面に近づくと、泳ぎに戻って浮き上がる
    const under = floor(position.x + leap.x * t, position.z + leap.z * t);
    if (rising < 0 && height < under + clearanceOver(under, FLOOR_CLEARANCE, bodyLength)) return false;
    if (t >= landing) return false;
  }
}

/** 体が長いほど高く跳ぶ */
export const leapSpeed = (vertical: number, bodyLength: number) =>
  (5 + 1.2 * Math.min(vertical, LEAP_VERTICAL_LIMIT)) * Math.sqrt(clamp(bodyLength / 14, 0.5, 1.8));

function launch(whale: WhaleState, controls: Controls, floor: FloorHeight) {
  const forward = whale.speed * Math.cos(whale.pitch);
  const up = leapSpeed(whale.verticalSpeed, whale.bodyLength);
  const leap = { x: Math.cos(whale.yaw) * forward, y: up, z: Math.sin(whale.yaw) * forward, launch: up };
  if (arcHitsLand(whale, leap, controls, floor)) return;
  // 弧の間は体の傾きが pitch だけになるので、上昇の操作などで起こしていた分を引き継ぐ
  whale.pitch = bodyPitch(whale);
  whale.leap = leap;
}

const arcPitch = ({ x, y, z }: Vec3) => clamp(Math.atan2(y, Math.hypot(x, z)), -PITCH_LIMIT, PITCH_LIMIT);

/** 跳ねている間の体のひねり。飛び出しと着水で 0 になるので、着水した後に巻き戻らない */
export const leapRoll = (vy: number, launch: number) => 1.4 * Math.sin(Math.PI * clamp((1 - vy / launch) / 2, 0, 1));

/** 水に落ちたか地面に近づいていれば弧を終える。上を向くか上昇を押していれば、そのまま空を泳ぎ出す */
function endLeap(whale: WhaleState, leap: NonNullable<WhaleState['leap']>, controls: Controls, floor: FloorHeight) {
  const ground = floor(whale.position.x, whale.position.z);
  const swimAway = swimsAway(whale, controls, leap.y);
  const splashed = whale.position.y < 0 && leap.y < 0;
  // 上りは地面を調べない。浅い海では、水面のすぐ上が地面からの余白の内側になる
  const grounded = leap.y < 0 && whale.position.y < ground + clearanceOver(ground, FLOOR_CLEARANCE, whale.bodyLength);
  // 上を向いて跳んだ弧は泳ぎ出す所までしか調べていないので、空中で向きを戻したら、その先を改めて調べる
  const blocked = arcHitsLand(whale, leap, controls, floor);
  if (!swimAway && !splashed && !grounded && !blocked) return false;
  whale.leap = null;
  // 弧の間は傾きが pitch だけなので、泳ぎの式にすぐ戻すと、浅い海では海底から浮く速さの分だけ頭が跳ねる
  whale.landing = 1;
  const arc = arcPitch(leap);
  if (!aimsUp(whale, controls)) whale.targetPitch = swimAway ? Math.max(0, arc) : arc * 0.6;
  limitTarget(whale);
  // 向きから決まる上下の速さは弧のものと違うので、差を lift に持たせて少しずつ抜く
  whale.lift = swimAway || blocked ? leap.y - whale.speed * dragAt(whale.position.y, whale.dash) * Math.sin(whale.pitch) : 0;
  whale.avoid = 0;
  return true;
}

function stepLeap(whale: WhaleState, leap: NonNullable<WhaleState['leap']>, controls: Controls, dt: number, floor: FloorHeight) {
  // 弧の間は速さを変えないので、dash も速さに見合う値より下げない。下げると着水後に減速せず、後から戻すと画が跳ぶ
  const usual = controls.throttle > 0 ? MAX_SPEED : CRUISE_SPEED;
  if (whale.speed > MAX_SPEED) whale.dash = Math.max(whale.dash, (whale.speed - usual) / (DASH_SPEED - usual));
  const yaw = steerLeap(whale, leap, controls, dt, floor);
  const middle = (whale.yaw + yaw) / 2;
  const forward = Math.hypot(leap.x, leap.z);
  leap.y -= LEAP_GRAVITY * dt;
  const braked = brakedFall(whale, leap, floor);
  const braking = braked > leap.y;
  if (braking) leap.y = Math.min(braked, leap.y + BRAKE_LIMIT * dt);
  whale.position.x += Math.cos(middle) * forward * dt;
  whale.position.y += leap.y * dt;
  whale.position.z += Math.sin(middle) * forward * dt;
  leap.x = Math.cos(yaw) * forward;
  leap.z = Math.sin(yaw) * forward;
  // 胴の曲がりは yawRate をそのまま使うので、曲がるのを断ったコマで一瞬で伸びないように、ならす
  whale.yawRate = approach(whale.yawRate, (yaw - whale.yaw) / dt, dt, 0.1);
  whale.yaw = yaw;
  limitTarget(whale);
  // 水から出る前の向きと弧の向きは、0.3rad ほど違う
  whale.pitch = approach(whale.pitch, arcPitch(leap), dt, LEAP_PITCH_TAU);
  whale.verticalSpeed = leap.y;
  // ひねりは上下の速さで決まるので、ブレーキで速さが戻る間は巻き戻さずに水平へ戻す
  whale.roll = approach(whale.roll, braking || leap.braked ? 0 : leapRoll(leap.y, leap.launch), dt, 0.3);
  leap.braked ||= braking;
}

/**
 * 地面の手前で止まれる下向きの速さの上限。水面より上で泳ぎに戻る所 (陸と浅瀬) が下になければ、そのまま水に落ちる。
 * 泳ぎの式は地面の近くの下向きの速さをすぐ消すので、弧のうちに落としておく
 */
function brakedFall({ position, bodyLength }: WhaleState, leap: Vec3, floor: FloorHeight) {
  let limit = -Infinity;
  if (leap.y >= -TOUCHDOWN_SPEED) return limit;
  for (const t of BRAKE_AHEAD) {
    const ground = floor(position.x + leap.x * t, position.z + leap.z * t);
    const floorY = ground + clearanceOver(ground, FLOOR_CLEARANCE, bodyLength);
    // 先にある自分より高い地面は壁で、下りて着く床ではない
    if (floorY <= 0 || ground >= position.y) continue;
    limit = Math.max(limit, -Math.sqrt(TOUCHDOWN_SPEED ** 2 + 2 * BRAKE * Math.max(0, position.y - floorY)));
  }
  return limit;
}

/** 次の向き。そちらへ跳ぶと陸に当たるときは、今の向きのまま跳ぶ */
function steerLeap(whale: WhaleState, leap: Vec3, controls: Controls, dt: number, floor: FloorHeight): number {
  const next = steer(whale, controls.turn, dt, 0);
  const forward = Math.hypot(leap.x, leap.z);
  const turned = { x: Math.cos(next.yaw) * forward, y: leap.y, z: Math.sin(next.yaw) * forward };
  if (next.yaw !== whale.yaw && arcHitsLand(whale, turned, controls, floor)) {
    whale.targetYaw = whale.yaw;
    return whale.yaw;
  }
  whale.targetYaw = next.targetYaw;
  return next.yaw;
}
