import * as THREE from 'three';
import { SPOUT_LIFE, type Spout } from '../sim/spouts';
import type { SpeciesId } from '../whale/species';
import { COMMON } from './glsl';
import { shader, type Lighting } from './material';
import { RIFT_CLIP_PARS } from './riftClip';
import { styleDefines, type StyleId } from './style';

const PARTICLES = 56;

/** 高さ (m)、横の広がり (高さ比)、V 字に分かれる度合い */
const FORMS: Record<SpeciesId, [height: number, spread: number, split: number]> = {
  // シロナガスは細く高く、ザトウは低くふさふさ。マッコウは一番大きい個体でも 5 m を超えない
  blue: [10.5, 0.07, 0],
  humpback: [3.2, 0.3, 0.22],
  sperm: [4.4, 0.22, 0],
  // 高さの資料が無いので、体格から決めた値
  orca: [2.4, 0.22, 0],
  narwhal: [1.5, 0.22, 0],
};

const vertexShader = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
${COMMON}
in vec2 corner;
in float particle;
in vec4 iPlace, iDirection, iForm;
out vec2 vUv;
out vec3 vWorld;
out float vAlpha, vSeed;

void main() {
  float seed = iForm.w;
  float h1 = hash2(ivec2(int(particle), int(seed)));
  float h2 = hash2(ivec2(int(particle) + 101, int(seed)));
  float h3 = hash2(ivec2(int(particle) + 211, int(seed)));
  float h4 = hash2(ivec2(int(particle) + 307, int(seed)));
  float age = iPlace.w;
  // 吹き出しは 0.7 秒ほど続く
  float t = age - h1 * .7;
  float H = iForm.x, spread = iForm.y;
  vec3 axis = normalize(iDirection.xyz);
  vec3 across = normalize(cross(axis, vec3(0., 0., 1.) + axis.yzx * .01));
  vec3 other = cross(axis, across);

  float along = H * (.03 + .97 * sqrt(h2)) * (1. - exp(-max(t, 0.) * 3.5));
  float angle = h3 * 6.2832;
  float wide = sqrt(h4) * spread * (.15 * H + along) * (1. + .35 * max(t, 0.));
  vec3 center = iPlace.xyz + axis * along + (across * cos(angle) + other * sin(angle)) * wide;
  // V 字は体の左右へ分ける。iDirection.w と軸で体の右を作る
  vec3 right = vec3(-sin(iDirection.w), 0., cos(iDirection.w));
  // 広がりの角度と同じ乱数で分けると偏りが出て、向きによって V 字が打ち消される
  center += right * (hash2(ivec2(int(particle) + 401, int(seed))) < .5 ? -1. : 1.) * iForm.z * along;
  // 風に流されながら、ゆっくり沈む
  center += vec3(.9, -.12 * max(t, 0.), .4) * max(t, 0.);

  float radius = H * (.035 + spread * .28) * (.55 + .7 * along / H) * (1. + .3 * max(t, 0.)) * (.7 + .6 * h4);
  float far = length(center - cameraPosition);
  // 遠くでも数ピクセルは残し、白く見えるようにする
  radius = max(radius, far * .0017);
#if STYLE == 1
  // 面がわかるように、大きい粒を少なく描く
  radius *= 1.55;
  t = particle < ${Math.round(PARTICLES * 0.45)}. ? t : -1.;
#endif
  float fade = smoothstep(0., .15, t) * (1. - smoothstep(1.6, ${SPOUT_LIFE}. - .7, t));
  vAlpha = fade;
  vUv = corner;
  vSeed = h1;
  vWorld = center;
  vec4 view = viewMatrix * vec4(center, 1.);
  view.xy += corner * radius * step(0., t);
  gl_Position = projectionMatrix * view;
  #include <logdepthbuf_vertex>
}`;

const fragmentShader = /* glsl */ `
#include <logdepthbuf_pars_fragment>
${COMMON}
${RIFT_CLIP_PARS}
in vec2 vUv;
in vec3 vWorld;
in float vAlpha, vSeed;
out vec4 outColor;

void main() {
  #include <logdepthbuf_fragment>
  float d = length(vUv);
  vec3 white = sunColor * .78 + ambientColor * .75;
  vec3 color = white;
#if STYLE == 0
  float alpha = (1. - smoothstep(.72, 1., d)) * .7;
  color = mix(white * vec3(.82, .9, 1.), white, smoothstep(-.3, .1, vUv.y));
#elif STYLE == 1
  float a = atan(vUv.y, vUv.x) + vSeed * 6.2832;
  float sector = floor(a / 1.0472);
  float edge = d * cos(a - (sector + .5) * 1.0472);
  float alpha = step(edge, .8) * .8;
  color *= .84 + .22 * fract(sector * .37 + vSeed * 3.);
#elif STYLE == 2
  float wobbly = d + (noise3(vec3(vUv * 2.3, vSeed * 40.)) - .5) * .7;
  float body = 1. - smoothstep(.55, .9, wobbly);
  float rim = body * smoothstep(.45, .75, wobbly);
  float alpha = body * .38 + rim * .25;
  color = mix(white, white * vec3(.72, .84, 1.), rim + .2);
#else
  float alpha = exp(-d * d * 3.2) * (1. - smoothstep(.75, 1., d)) * .42;
  alpha *= .55 + .9 * noise3(vec3(vUv * 3.1, vSeed * 40.));
  color += sunColor * pow(max(dot(normalize(vWorld - cameraPosition), sunDir), 0.), 6.) * .8;
#endif
  alpha *= vAlpha;
  // vWorld は粒の中心なので、粒ごとに残すか捨てるかが決まる
  if (alpha < .004 || riftKept(vWorld) < 0.) discard;
  outColor = vec4(applyFog(color, vWorld), alpha);
}`;

const ATTRIBUTES = ['iPlace', 'iDirection', 'iForm'] as const;
const STRIDE = ATTRIBUTES.length * 4;

export function createSpouts(lighting: Lighting, style: StyleId) {
  const corners = new Float32Array(PARTICLES * 8);
  const particles = new Float32Array(PARTICLES * 4);
  const indices: number[] = [];
  for (let i = 0; i < PARTICLES; i++) {
    corners.set([-1, -1, 1, -1, 1, 1, -1, 1], i * 8);
    particles.fill(i, i * 4, i * 4 + 4);
    indices.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
  }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PARTICLES * 12), 3));
  geometry.setAttribute('corner', new THREE.BufferAttribute(corners, 2));
  geometry.setAttribute('particle', new THREE.BufferAttribute(particles, 1));
  geometry.setIndex(indices);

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

  let buffer: THREE.InstancedInterleavedBuffer | undefined;
  let array = new Float32Array(0);
  const allocate = (capacity: number) => {
    array = new Float32Array(capacity * STRIDE);
    const created = new THREE.InstancedInterleavedBuffer(array, STRIDE).setUsage(THREE.DynamicDrawUsage);
    ATTRIBUTES.forEach((name, i) => geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(created, 4, i * 4)));
    return created;
  };

  return {
    object: mesh,
    /** renderer の warmUp に渡す、粒を 1 回だけ描くメッシュ */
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
    draw(pool: readonly Spout[], time: number, origin: { x: number; z: number }) {
      if (array.length < pool.length * STRIDE) buffer = allocate(pool.length);
      let count = 0;
      for (const spout of pool) {
        const age = time - spout.start;
        if (age < 0 || age >= SPOUT_LIFE) continue;
        const [height, spread, split] = FORMS[spout.species];
        const { position, direction, swell } = spout;
        const big = style === 'pictureBook' ? 1 : 0;
        const at = count++ * STRIDE;
        array[at] = position.x + swell.x * big - origin.x;
        array[at + 1] = position.y + swell.y * big;
        array[at + 2] = position.z + swell.z * big - origin.z;
        array[at + 3] = age;
        array[at + 4] = direction.x;
        array[at + 5] = direction.y;
        array[at + 6] = direction.z;
        array[at + 7] = spout.yaw;
        array[at + 8] = height * spout.size;
        array[at + 9] = spread;
        array[at + 10] = split;
        array[at + 11] = spout.seed;
      }
      geometry.instanceCount = count;
      mesh.visible = count > 0;
      if (buffer && count > 0) buffer.needsUpdate = true;
    },
  };
}
