// カメラの周りの箱に雨粒を置き、世界に固定して落とし続ける。写実では遠くに雨の柱も立てる
import * as THREE from 'three';
import { COMMON } from './glsl';
import { shader, type Lighting } from './material';
import { styleDefines, type StyleId } from './style';

const BOX = new THREE.Vector3(110, 70, 110);
const FALL = { x: 2.5, y: -26, z: 0.9 };
const DROPS: Record<StyleId, number> = { pictureBook: 1500, lowPoly: 1100, watercolor: 850, realistic: 4200 };
const SHAFTS = 7;
const SHAFT_CELL = 2400;

const OCCLUSION = /* glsl */ `
#ifdef OVERLAY
uniform sampler2D sceneDepth;
/** 雲の後に描くときは深度テストが使えないので、場面の深度と比べる */
void hideBehindScene() {
  float behind = texelFetch(sceneDepth, ivec2(gl_FragCoord.xy), 0).r;
#if defined(USE_LOGARITHMIC_DEPTH_BUFFER)
  if (behind < log2(vFragDepth) * logDepthBufFC * .5) discard;
#elif defined(USE_REVERSED_DEPTH_BUFFER)
  if (behind > gl_FragCoord.z) discard;
#else
  if (behind < gl_FragCoord.z) discard;
#endif
}
#endif
`;

const dropVertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
uniform vec3 drift, forward;
out vec2 vUv;
out vec3 vWorld;
out float vSeed;

void main() {
  vec3 size = vec3(${BOX.x}., ${BOX.y}., ${BOX.z}.);
  ivec2 key = ivec2(gl_InstanceID, 0);
  vec3 seed = vec3(hash2(key), hash2(key + ivec2(0, 1)), hash2(key + ivec2(0, 2)));
  // クジラが入るように、箱の中心はカメラの前に置く
  vec3 center = cameraPosition + forward * 35.;
  vec3 p = center + mod(seed * size + drift - center, size) - size * .5;
  vec3 along = normalize(vec3(${FALL.x}, ${FALL.y}., ${FALL.z}));
  vec3 toEye = cameraPosition - p;
  float far = length(toEye);
  vec3 side = normalize(cross(along, toEye));
#if STYLE == 0
  float len = 2.4, width = max(.06, far * .0016);
#elif STYLE == 1
  float len = 1.7, width = max(.11, far * .0022);
#elif STYLE == 2
  float len = 3.6, width = max(.22, far * .004);
#else
  float len = 1.5, width = max(.014, far * .0007);
#endif
  len *= .7 + .6 * seed.x;
  vec3 world = p + along * position.y * len + side * position.x * width;
  vUv = position.xy * 2.;
  vWorld = world;
  vSeed = seed.z;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.);
  // 海より下と雲より上には降らない。目の前の粒は大きな板になるので消す
  if (p.y < 0. || p.y > 800. || far < 6.) gl_Position = vec4(0., 0., 2., 0.);
  #include <logdepthbuf_vertex>
}`;

const dropFragment = /* glsl */ `
#include <logdepthbuf_pars_fragment>
${COMMON}
uniform float amount;
in vec2 vUv;
in vec3 vWorld;
in float vSeed;
out vec4 outColor;
${OCCLUSION}

void main() {
  #include <logdepthbuf_fragment>
#ifdef OVERLAY
  hideBehindScene();
  if (underwaterPixel(vWorld)) discard;
#endif
  vec3 light = sunColor * .55 + ambientColor;
  float ends = 1. - abs(vUv.y);
#if STYLE == 0
  vec3 color = light * vec3(.95, 1.02, 1.12) + .06;
  float alpha = step(abs(vUv.x), .8) * smoothstep(0., .25, ends) * .75;
#elif STYLE == 1
  vec3 color = light * (vSeed > .5 ? vec3(.8, .95, 1.1) : vec3(1.05, 1.1, 1.15));
  float alpha = step(abs(vUv.x), ends) * .78;
#elif STYLE == 2
  vec3 color = mix(light * vec3(.72, .84, 1.08), light * 1.15, vSeed);
  float bleed = noise3(vec3(vUv.x * 1.5, vUv.y * 4., vSeed * 60.));
  float alpha = (1. - smoothstep(.25, 1., abs(vUv.x) + bleed * .5 - .2)) * smoothstep(0., .5, ends) * (.26 + .38 * bleed);
#else
  vec3 color = light * .95 + .04;
  float alpha = (1. - abs(vUv.x)) * ends * (.5 + .4 * vSeed);
#endif
  // MSAA の縁では vUv が三角形の外へ外挿されて、負の値になりうる
  alpha = clamp(alpha, 0., 1.) * smoothstep(6., 16., distance(vWorld, cameraPosition)) * min(amount * 2., 1.);
  outColor = vec4(applyFog(color, vWorld), alpha);
}`;

const shaftVertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
uniform vec2 drift;
out vec2 vUv;
out vec3 vWorld;
out float vSeed;

void main() {
  ivec2 slot = ivec2(gl_InstanceID % ${SHAFTS}, gl_InstanceID / ${SHAFTS}) - ${(SHAFTS - 1) / 2};
  // 雲と一緒に流れる升目に 1 本ずつ置く
  vec2 cell = floor((cameraPosition.xz - drift) / ${SHAFT_CELL}.) + vec2(slot);
  ivec2 key = ivec2(cell);
  float h = hash2(key), h2 = hash2(key + 31);
  vec2 base = (cell + vec2(h, h2)) * ${SHAFT_CELL}. + drift;
  vec2 away = base - cameraPosition.xz;
  float width = 260. + 520. * hash2(key + 67);
  vec2 side = normalize(vec2(-away.y, away.x));
  // 風下へ傾ける
  float height = position.y * 850. + 425.;
  vec3 world = vec3(base.x, height, base.y);
  world.xz += side * position.x * width - vec2(.14, .05) * height;
  vUv = vec2(position.x * 2., position.y + .5);
  vWorld = world;
  vSeed = h;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.);
  if (hash2(key + 97) > .42) gl_Position = vec4(0., 0., 2., 0.);
  #include <logdepthbuf_vertex>
}`;

const shaftFragment = /* glsl */ `
#include <logdepthbuf_pars_fragment>
${COMMON}
uniform float amount;
in vec2 vUv;
in vec3 vWorld;
in float vSeed;
out vec4 outColor;
${OCCLUSION}

void main() {
  #include <logdepthbuf_fragment>
#ifdef OVERLAY
  hideBehindScene();
  if (underwaterPixel(vWorld)) discard;
#endif
  float streak = noise3(vec3(vUv.x * 7. + vSeed * 40., vUv.y * .8, vSeed * 9.));
  float fine = noise3(vec3(vUv.x * 23., vUv.y * 2.5, vSeed * 17.));
  float away = distance(vWorld.xz, cameraPosition.xz);
  float alpha = (1. - smoothstep(.2, 1., abs(vUv.x))) * smoothstep(.3, .8, streak * .75 + fine * .25);
  alpha *= (1. - smoothstep(250., 450., cameraPosition.y)) * smoothstep(0., .25, vUv.y) * (1. - smoothstep(.55, 1., vUv.y)) * smoothstep(900., 2200., away) * (1. - smoothstep(6000., 8500., away));
  if (alpha < .01) discard;
  // 明るいと光の柱に見えるので、空より暗い灰色にする
  vec3 color = (sunColor * .2 + ambientColor * .7) * .6;
  outColor = vec4(applyFog(color, vWorld), alpha * .45 * amount);
}`;

const quad = (instances: number) => {
  const geometry = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(1, 1) as never);
  geometry.instanceCount = instances;
  return geometry;
};

export function createRain(lighting: Lighting, style: StyleId) {
  const amount = { value: 0 };
  const overlaid = style === 'realistic';
  const sceneDepth = { value: null as THREE.Texture | null };
  const material = (uniforms: Record<string, THREE.IUniform>, vertex: string, fragmentShader: string) =>
    shader({
      uniforms: { ...lighting, amount, sceneDepth, ...uniforms },
      defines: { ...styleDefines(style), ...(overlaid && { OVERLAY: '' }) },
      vertexShader: `${COMMON}\n${vertex}`,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      depthTest: !overlaid,
      side: THREE.DoubleSide,
    });
  const mesh = (geometry: THREE.BufferGeometry, of: THREE.Material, order: number) => {
    const created = new THREE.Mesh(geometry, of);
    created.frustumCulled = false;
    // 雲 (1, 2) より後に描く
    created.renderOrder = order;
    return created;
  };

  const drift = { value: new THREE.Vector3() };
  const forward = { value: new THREE.Vector3() };
  const dropMaterial = material({ drift, forward }, dropVertex, dropFragment);
  const dropGeometry = quad(DROPS[style]);
  const drops = mesh(dropGeometry, dropMaterial, 3);
  const group = new THREE.Group().add(drops);

  const shaftDrift = { value: new THREE.Vector2() };
  const shafts =
    style === 'realistic'
      ? mesh(quad(SHAFTS * SHAFTS), material({ drift: shaftDrift }, shaftVertex, shaftFragment), 2.5)
      : null;
  if (shafts) group.add(shafts);
  group.visible = false;

  const wrap = (value: number, period: number) => ((value % period) + period) % period;

  return {
    object: group,
    sceneDepth,
    /** renderer の warmUp に渡す、1 回だけ描くメッシュ */
    warmUpTargets() {
      return [drops, shafts].flatMap((target) => {
        if (!target) return [];
        const geometry = target.geometry.clone() as THREE.InstancedBufferGeometry;
        geometry.instanceCount = 1;
        return [mesh(geometry, target.material as THREE.Material, 0)];
      });
    },
    /** rain はカメラの高さでの雨の強さ */
    update(
      rain: number,
      camera: THREE.Camera,
      time: number,
      origin: { x: number; z: number },
      cloudOffset: { x: number; z: number },
    ) {
      group.visible = rain > 0.01;
      if (!group.visible) return;
      amount.value = rain;
      dropGeometry.instanceCount = Math.ceil(DROPS[style] * rain);
      drift.value.set(
        wrap(FALL.x * time - origin.x, BOX.x),
        wrap(FALL.y * time, BOX.y),
        wrap(FALL.z * time - origin.z, BOX.z),
      );
      camera.getWorldDirection(forward.value);
      shaftDrift.value.set(-cloudOffset.x, -cloudOffset.z);
      // 柱は雲との前後を比べずに重ねるので、雲の底に近づく前に消す
      if (shafts) shafts.visible = camera.position.y < 450;
    },
  };
}
