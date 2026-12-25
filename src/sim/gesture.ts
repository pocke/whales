import { clamp, smoothstep } from './math';

/** 泳いでいる姿勢に上乗せする分。right と up は体の右と上への位置のずれ (m) */
export interface Pose {
  yaw: number;
  pitch: number;
  roll: number;
  right: number;
  up: number;
}

export interface Gesture {
  duration: number;
  /** progress は 0〜1。両端では、何も足さないのと同じ姿勢を返す (角度は 2π の倍数でもよい) */
  at(progress: number): Partial<Pose>;
}

/** プレイヤーの体を指す鍵。NPC は Npc そのものを鍵にする */
export const PLAYER_BODY = {};

/** 体ごとに 1 つ。体は PLAYER_BODY や Npc など、何でもよい */
export type Gestures = WeakMap<object, { gesture: Gesture; start: number }>;

export const createGestures = (): Gestures => new WeakMap();

export function startGesture(gestures: Gestures, body: object, gesture: Gesture, start: number): void {
  gestures.set(body, { gesture, start });
}

export function poseAt(
  gestures: Gestures,
  body: object,
  time: number,
  out: Pose = { yaw: 0, pitch: 0, roll: 0, right: 0, up: 0 },
): Pose {
  out.yaw = out.pitch = out.roll = out.right = out.up = 0;
  const playing = gestures.get(body);
  if (!playing) return out;
  const progress = (time - playing.start) / playing.gesture.duration;
  if (progress > 0 && progress < 1) Object.assign(out, playing.gesture.at(progress));
  return out;
}

/** 進む向きの周りに、体を回しながら 1 周する */
export const spiral = (radius = 5, duration = 5): Gesture => ({
  duration,
  at(progress) {
    const angle = 2 * Math.PI * smoothstep(progress);
    return { roll: angle, right: Math.sin(angle) * radius, up: (1 - Math.cos(angle)) * radius };
  },
});

/** その場で体をひねって 1 回転し、少し浮く */
export const twist = (duration = 2.4): Gesture => ({
  duration,
  at(progress) {
    const lift = Math.sin(Math.PI * clamp(progress, 0, 1));
    return { roll: 2 * Math.PI * smoothstep(progress), up: lift * 3, pitch: lift * 0.2 };
  },
});
