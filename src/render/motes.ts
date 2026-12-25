import * as THREE from 'three';
import type { Mote } from '../sim/ability';
import { COMMON } from './glsl';
import { shader, type Lighting } from './material';
import { RIFT_CLIP_PARS } from './riftClip';
import { styleDefines, type StyleId } from './style';

const vertexShader = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
in vec4 iPlace, iLook;
out vec2 vUv;
out vec3 vWorld;
flat out vec4 vLook;

void main() {
  vec4 view = viewMatrix * vec4(iPlace.xyz, 1.);
  // 遠くでも数ピクセルは残す
  view.xy += position.xy * max(iPlace.w, -view.z * .0016);
  vUv = position.xy;
  vWorld = iPlace.xyz;
  vLook = iLook;
  // 目の前を通る粒で画面が覆われないようにする
  vLook.w = iLook.y > .5 ? 1. : smoothstep(8., 40., -view.z);
  gl_Position = projectionMatrix * view;
  #include <logdepthbuf_vertex>
}`;

const fragmentShader = /* glsl */ `
#include <logdepthbuf_pars_fragment>
${COMMON}
${RIFT_CLIP_PARS}
in vec2 vUv;
in vec3 vWorld;
flat in vec4 vLook;
out vec4 outColor;

void main() {
  #include <logdepthbuf_fragment>
  float age = vLook.x, spark = vLook.y, seed = vLook.z;
  float d = length(vUv);
#if STYLE == 0
  float alpha = 1. - smoothstep(.7, 1., d);
#elif STYLE == 1
  float a = atan(vUv.y, vUv.x) + seed * 6.2832;
  float edge = d * cos(a - (floor(a / 1.0472) + .5) * 1.0472);
  float alpha = step(edge, .8);
#elif STYLE == 2
  float wobbly = d + (noise3(vec3(vUv * 2.3, seed * 40.)) - .5) * .7;
  float alpha = (1. - smoothstep(.55, .9, wobbly)) * (.7 + .3 * smoothstep(.45, .75, wobbly));
#else
  float alpha = exp(-d * d * 3.2) * (1. - smoothstep(.75, 1., d));
#endif
  vec3 color = sunColor * .78 + ambientColor * .75;
  // 光の粒は、夜でも自分で光る
  if (spark > .5) color = mix(vec3(.1, .65, 1.) * 1.3, vec3(1.6), exp(-d * d * 7.));
  alpha *= smoothstep(0., .15, age) * (1. - smoothstep(.6, 1., age)) * (spark > .5 ? .95 : .55) * vLook.w;
  if (alpha < .004 || riftKept(vWorld) < 0.) discard;
  outColor = vec4(applyFog(color, vWorld), alpha);
}`;

export function createMotes(lighting: Lighting, style: StyleId) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const material = shader({
    defines: styleDefines(style),
    uniforms: { ...lighting },
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.visible = false;

  let array = new Float32Array(0);
  let buffer: THREE.InstancedInterleavedBuffer | undefined;
  const allocate = (capacity: number) => {
    array = new Float32Array(capacity * 8);
    buffer = new THREE.InstancedInterleavedBuffer(array, 8).setUsage(THREE.DynamicDrawUsage);
    ['iPlace', 'iLook'].forEach((name, i) => geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(buffer!, 4, i * 4)));
  };
  allocate(1);

  return {
    object: mesh,
    warmUpTarget() {
      const sample = geometry.clone();
      sample.instanceCount = 1;
      const target = new THREE.Mesh(sample, material);
      target.frustumCulled = false;
      return target;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
    draw(motes: readonly Mote[], time: number, origin: { x: number; z: number }) {
      if (array.length < motes.length * 8) allocate(motes.length);
      let count = 0;
      motes.forEach((mote, i) => {
        const age = (time - mote.born) / mote.life;
        if (!(age >= 0 && age < 1)) return;
        const at = count++ * 8;
        array[at] = mote.from.x + (mote.to.x - mote.from.x) * age - origin.x;
        array[at + 1] = mote.from.y + (mote.to.y - mote.from.y) * age;
        array[at + 2] = mote.from.z + (mote.to.z - mote.from.z) * age - origin.z;
        array[at + 3] = mote.size * (mote.kind === 'vapor' ? 0.6 + age : 1 - age * 0.5);
        array[at + 4] = age;
        array[at + 5] = mote.kind === 'spark' ? 1 : 0;
        array[at + 6] = (i * 0.618) % 1;
      });
      geometry.instanceCount = count;
      mesh.visible = count > 0;
      if (count > 0) buffer!.needsUpdate = true;
    },
  };
}
