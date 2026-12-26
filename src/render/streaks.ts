import * as THREE from 'three';
import { MAX_DT, type WhaleState } from '../sim/flight';
import { kickSurge } from '../sim/kick';
import { createRandom } from '../sim/math';
import { COMMON } from './glsl';
import { shader, type Lighting } from './material';
import { RIFT_CLIP_PARS } from './riftClip';
import { styleDefines, type StyleId } from './style';

const COUNT = 56;
/** 筋が後ろへ流れていく範囲 (体長の倍数) */
const SPAN = 4;

const vertexShader = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
in vec4 iSeed;
uniform vec3 head, forward;
uniform float flow, amount, bodyLength;
out vec2 vUv;
out vec3 vWorld;
flat out vec3 vLook;

void main() {
  float s = fract(iSeed.x + flow);
  vec3 right = normalize(cross(forward, vec3(0., 1., 0.)));
  vec3 up = cross(right, forward);
  float angle = iSeed.z * 6.2832;
  vec3 place = head - forward * (s * ${SPAN}.) * bodyLength
    + (right * cos(angle) + up * sin(angle)) * (.24 + .42 * iSeed.y) * bodyLength;
  float bubble = step(place.y, 0.);
  vec3 toCamera = cameraPosition - place;
  float distance = length(toCamera);
  vec3 at;
  if (bubble > .5) {
    vec4 view = viewMatrix * vec4(place, 1.);
    view.xy += position.xy * max(bodyLength * (.008 + .016 * iSeed.w), distance * .002);
    at = place;
    gl_Position = projectionMatrix * view;
  } else {
    vec3 side = normalize(cross(forward, toCamera));
    at = place + forward * position.x * bodyLength * (.2 + .35 * iSeed.w) + side * position.y * max(bodyLength * .006, distance * .0014);
    gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.);
  }
  vUv = position.xy;
  vWorld = at;
  // 目の前を横切る筋で画面が覆われないようにする
  vLook = vec3(amount * smoothstep(0., .15, s) * (1. - smoothstep(.65, 1., s)) * smoothstep(6., 24., distance), iSeed.w, bubble);
  #include <logdepthbuf_vertex>
}`;

const fragmentShader = /* glsl */ `
#include <logdepthbuf_pars_fragment>
${COMMON}
${RIFT_CLIP_PARS}
in vec2 vUv;
in vec3 vWorld;
flat in vec3 vLook;
out vec4 outColor;

void main() {
  #include <logdepthbuf_fragment>
  float strength = vLook.x, seed = vLook.y, bubble = vLook.z;
  vec2 p = bubble > .5 ? vUv : vec2(vUv.x, vUv.y / max(.15, .55 + .45 * vUv.x));
  float d = length(p);
#if STYLE == 0
  float alpha = (1. - smoothstep(.8, 1., d)) * .85;
#elif STYLE == 1
  float alpha = step(abs(p.x) + abs(p.y), 1.) * .8;
#elif STYLE == 2
  float wobbly = d + (noise3(vec3(vUv * vec2(3.5, 1.6), seed * 40.)) - .5) * .9;
  float alpha = (1. - smoothstep(.55, .95, wobbly)) * (.55 + .45 * smoothstep(.35, .75, wobbly));
#else
  float alpha = exp(-d * d * 2.6) * (1. - smoothstep(.75, 1., d)) * .5;
#endif
  vec3 color = sunColor * .7 + ambientColor * .85;
  if (bubble > .5) alpha *= .35 + .65 * smoothstep(.35, .8, d);
  alpha *= strength;
  if (alpha < .004 || riftKept(vWorld) < 0.) discard;
  outColor = vec4(applyFog(color, vWorld), alpha);
}`;

/** ダッシュしているクジラの後ろに流れる空気の筋。海の中では泡になる */
export function createStreaks(lighting: Lighting, style: StyleId) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const random = createRandom(28);
  geometry.setAttribute('iSeed', new THREE.InstancedBufferAttribute(Float32Array.from({ length: COUNT * 4 }, random), 4));
  geometry.instanceCount = COUNT;
  const uniforms = {
    head: { value: new THREE.Vector3() },
    forward: { value: new THREE.Vector3(1, 0, 0) },
    flow: { value: 0 },
    amount: { value: 0 },
    bodyLength: { value: 14 },
  };
  const material = shader({
    defines: styleDefines(style),
    uniforms: { ...lighting, ...uniforms },
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.visible = false;
  let last = 0;

  return {
    object: mesh,
    warmUpTarget() {
      const target = new THREE.Mesh(geometry, material);
      target.frustumCulled = false;
      return target;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
    /** whale は、自分のクジラを描かないときは null */
    draw(whale: WhaleState | null, length: number, time: number) {
      const dt = Math.min(Math.max(0, time - last), MAX_DT);
      last = time;
      const amount = whale ? Math.min(1, whale.dash + 0.5 * kickSurge(whale, whale.tempo)) : 0;
      mesh.visible = amount > 0.02;
      if (!whale || !mesh.visible) return;
      const { position, yaw, pitch } = whale;
      uniforms.head.value.set(position.x, position.y, position.z);
      uniforms.forward.value.set(Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch), Math.sin(yaw) * Math.cos(pitch));
      uniforms.flow.value = (uniforms.flow.value + (whale.speed * dt) / (SPAN * length)) % 1;
      uniforms.amount.value = amount;
      uniforms.bodyLength.value = length;
    },
  };
}
