import * as THREE from 'three';
import { SPLASH_LIFE, type WaterFx } from '../sim/waterFx';
import { COMMON } from './glsl';
import { shader, type Lighting } from './material';
import { RIFT_CLIP_PARS } from './riftClip';
import { styleDefines, type StyleId } from './style';

const DROPS = 96;
const RINGS = 3;
const BUBBLES = 40;
const PARTICLES = DROPS + RINGS + BUBBLES;
const KINDS = { enter: 0, exit: 1, drip: 2 };

const vertexShader = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
${COMMON}
in vec2 corner;
in float particle;
/** xyz: 起きた場所、w: 経った秒数 */
in vec4 iPlace;
/** x: 体長、y: 強さ、z: 種類、w: 乱数の種 */
in vec4 iForm;
out vec2 vUv;
out vec3 vWorld;
out float vAlpha, vShape, vSeed;

void main() {
  int i = int(particle), seed = int(iForm.w);
  float h1 = hash2(ivec2(i, seed)), h2 = hash2(ivec2(i + 101, seed)), h3 = hash2(ivec2(i + 211, seed)), h4 = hash2(ivec2(i + 307, seed));
  float size = iForm.x, power = iForm.y, kind = iForm.z;
  float t = iPlace.w;
  float angle = h1 * 6.2832;
  vec2 around = vec2(cos(angle), sin(angle));
  vec3 center = iPlace.xyz;
  float radius = 0., alpha = 0.;
  vShape = 0.;
  bool flat_ = false;
  if (kind > 1.5) {
    // 体から落ちる滴
    // 強さは時間とともに下がるので、滴の数が減っていく
    if (float(i) < 14. * power) {
      center += vec3(around.x, 0., around.y) * size * .2 * sqrt(h2) - vec3(0., size * .08 + 6. * t * t + h3 * 2. * t, 0.);
      radius = .12 + .14 * h4;
      alpha = (1. - smoothstep(.8, 1.6, t)) * step(.0, center.y);
    }
  } else if (i < ${DROPS}) {
    float delay = h4 * .25;
    float life = t - delay;
    bool puff = i >= ${DROPS - 24};
    float up = sqrt(size) * (2. + 4.5 * power) * (puff ? .25 + .35 * h2 : .35 + .95 * h2 * h2);
    float out_ = sqrt(size) * (.4 + 2.2 * power) * (puff ? .5 * h3 : .25 + .75 * h3);
    // 体の形に沿って、周りから上がる
    center.xz += around * (size * (.08 + .14 * h3) + out_ * max(life, 0.));
    center.y += up * max(life, 0.) - 4.9 * life * life;
    radius = puff ? size * (.06 + .08 * power) * (.6 + h1) * (1. + 1.6 * max(life, 0.)) : (.12 + .3 * h1 * h1) * (.6 + size * .05);
    alpha = step(0., life) * smoothstep(-.2, .6, center.y) * (puff ? .7 * (1. - smoothstep(.6, 2., life)) : 1.);
    vShape = puff ? 1. : 0.;
  } else if (i < ${DROPS + RINGS}) {
    float n = float(i - ${DROPS});
    float life = t - n * .45;
    flat_ = true;
    center.y = .65 + .03 * n;
    radius = n < .5 ? size * (.35 + .3 * power) + 2.5 * sqrt(max(life, 0.)) : size * .25 + (3. + 3. * power) * max(life, 0.);
    alpha = step(0., life) * (1. - smoothstep(1., ${SPLASH_LIFE}. - n * .5 - .5, life)) * (.35 + .65 * power);
    vShape = n < .5 ? 3. : 2.;
  } else {
    // 水の中の泡
    float depth = size * (.1 + .7 * h2) * (.3 + power) * (kind < .5 ? 1. : .35);
    float rise = (1.2 + 2.5 * h3) * max(t - .15, 0.);
    center.xz += around * size * (.06 + .2 * h4) * (1. + .15 * t);
    center.x += sin(t * 3. + h1 * 6.) * .2;
    center.y = min(-depth * smoothstep(0., .5, t) - .3 + rise, -.25);
    radius = .05 + .22 * h1 * h1 * min(size / 10., 1.5);
    alpha = (1. - smoothstep(2., 4.5, t)) * step(center.y, -.3);
    vShape = 4.;
  }
#if STYLE == 1
  // 面がわかるように、大きい粒を少なく描く
  radius *= flat_ ? 1. : 1.4;
  if (!flat_ && mod(particle, 2.) > .5) alpha = 0.;
#endif
  vUv = corner;
  vSeed = h2;
  vAlpha = alpha;
  if (!flat_) radius = max(radius, length(center - cameraPosition) * .0012);
  vec3 world = center;
  if (flat_) world.xz += corner * radius;
  vWorld = world;
  vec4 view = viewMatrix * vec4(world, 1.);
  if (!flat_) view.xy += corner * radius;
  gl_Position = alpha > 0. ? projectionMatrix * view : vec4(2., 2., 2., 1.);
  #include <logdepthbuf_vertex>
}`;

const fragmentShader = /* glsl */ `
#include <logdepthbuf_pars_fragment>
${COMMON}
${RIFT_CLIP_PARS}
in vec2 vUv;
in vec3 vWorld;
in float vAlpha, vShape, vSeed;
out vec4 outColor;

void main() {
  #include <logdepthbuf_fragment>
  float d = length(vUv);
#if STYLE == 1
  float a = atan(vUv.y, vUv.x) + vSeed * 6.2832;
  float sector = floor(a / 1.0472);
  d *= cos(a - (sector + .5) * 1.0472) / .866;
#elif STYLE == 2
  d += (noise3(vec3(vUv * 3., vSeed * 40.)) - .5) * (vShape > 1.5 && vShape < 3.5 ? .08 : .5);
#endif
  vec3 white = sunColor * .8 + ambientColor * .8;
  vec3 color = white;
  float alpha;
  if (vShape < .5) {
    alpha = (1. - smoothstep(.6, 1., d)) * .9;
  } else if (vShape < 1.5) {
    alpha = exp(-d * d * 3.) * (1. - smoothstep(.7, 1., d)) * (.6 + .8 * noise3(vec3(vUv * 2.6, vSeed * 40.)));
  } else if (vShape < 3.5) {
    // 波紋。最初の 1 枚は内側まで泡立つ
    float ring = smoothstep(.72, .9, d) * (1. - smoothstep(.92, 1., d));
    float foam = vShape > 2.5 ? (1. - smoothstep(.5, 1., d)) * smoothstep(.42, .7, noise3(vec3(vUv * 7., vSeed * 40.))) : 0.;
    alpha = max(ring * (.5 + .5 * noise3(vec3(vUv * 9., vSeed * 9.))), foam) * .8;
  } else {
    // 泡は縁と、左上の光だけが見える
    float rim = smoothstep(.55, .85, d) * (1. - smoothstep(.9, 1., d));
    float shine = 1. - smoothstep(.1, .3, length(vUv - vec2(-.35, .35)));
    alpha = rim * .7 + shine * .8 + .08 * (1. - smoothstep(.8, 1., d));
    color = mix(white, waterBright * waterLight() * 2., .3) + waterLight() * .2;
  }
  alpha *= vAlpha;
  if (alpha < .006 || riftKept(vWorld) < 0.) discard;
  outColor = vec4(applyFog(color, vWorld), alpha);
}`;

const ATTRIBUTES = ['iPlace', 'iForm'] as const;
const STRIDE = ATTRIBUTES.length * 4;

/** 水しぶき、波紋、泡、滴る水。出来事 1 件がインスタンス 1 つ */
export function createSplash(lighting: Lighting, style: StyleId, fx: WaterFx) {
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
  const array = new Float32Array(fx.splashes.length * STRIDE);
  const buffer = new THREE.InstancedInterleavedBuffer(array, STRIDE).setUsage(THREE.DynamicDrawUsage);
  ATTRIBUTES.forEach((name, i) => geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(buffer, 4, i * 4)));

  const material = shader({
    defines: styleDefines(style),
    uniforms: { ...lighting },
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.visible = false;

  return {
    object: mesh,
    warmUpTarget() {
      const sample = geometry.clone();
      sample.instanceCount = 1;
      const target = new THREE.Mesh(sample, material);
      target.frustumCulled = false;
      return target;
    },
    draw(origin: { x: number; z: number }) {
      let count = 0;
      for (const splash of fx.splashes) {
        if (splash.start < 0) continue;
        const at = count++ * STRIDE;
        array[at] = splash.x - origin.x;
        array[at + 1] = splash.y;
        array[at + 2] = splash.z - origin.z;
        array[at + 3] = fx.time - splash.start;
        array[at + 4] = splash.size;
        array[at + 5] = splash.strength;
        array[at + 6] = KINDS[splash.kind];
        array[at + 7] = splash.seed;
      }
      geometry.instanceCount = count;
      mesh.visible = count > 0;
      if (count > 0) buffer.needsUpdate = true;
    },
  };
}
