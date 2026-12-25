import * as THREE from 'three';
import type { RiftPose } from '../sim/rift';

/** 裂け目の面でメッシュを切るための uniform。画風の場面ごとに 1 組を、切りたい材質で共有する */
export const createRiftClip = () => ({
  riftCenter: { value: new THREE.Vector3() },
  riftNormal: { value: new THREE.Vector3() },
  riftSide: { value: 0 },
});

export type RiftClip = ReturnType<typeof createRiftClip>;

/** side は残す側。1 は裂け目の奥、-1 は手前、0 は切らない */
export function setRiftClip(clip: RiftClip, side: 1 | -1 | 0, pose?: RiftPose, origin = { x: 0, z: 0 }): void {
  clip.riftSide.value = side;
  if (!pose) return;
  clip.riftCenter.value.set(pose.x - origin.x, pose.y, pose.z - origin.z);
  clip.riftNormal.value.set(Math.cos(pose.yaw), 0, Math.sin(pose.yaw));
}

/**
 * COMMON の後に差し込む。riftKept(vWorld) が負の画素は、微分を使い終えた後に discard し、
 * riftGlow(riftKept(vWorld)) を色に足すと切り口が光る
 */
export const RIFT_CLIP_PARS = /* glsl */ `
uniform vec3 riftCenter, riftNormal;
uniform float riftSide;
float riftKept(vec3 p) {
  if (riftSide == 0.) return 1e6;
  // 原点の移動で揺らぎが変わらないように、裂け目の中心からの位置で読む
  vec3 q = p - riftCenter;
  // 手前側の画風は面の奥を深度テストで落とすので、境目は面の手前側にだけ揺らす。両側に揺らすと穴が開く
  return riftSide * (dot(riftNormal, q) + noise3(q * 1.4) * .7);
}
vec3 riftGlow(float kept) {
  return vec3(.55, .8, 1.3) * exp(-max(kept, 0.) * 3.5);
}
`;
