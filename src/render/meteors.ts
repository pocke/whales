// 流れ星。カメラから 20km の空に描くので、クジラと雲と、それより近い地形の後ろになる
import * as THREE from 'three';
import { MAX_METEORS, METEOR_LIFE, type Meteor } from '../sim/nightSky';
import { shader } from './material';
import { styleDefines, type StyleId } from './style';

const vertexShader = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
in vec4 iFrom, iTo;
out vec2 vUv;
out float vFade;

void main() {
  float t = iFrom.w / ${METEOR_LIFE};
  // 頭が先に進み、尾が追いかける
  vec3 head = normalize(mix(iFrom.xyz, iTo.xyz, clamp(t * 1.5, 0., 1.)));
  vec3 tail = normalize(mix(iFrom.xyz, iTo.xyz, clamp(t * 1.5 - .55, 0., 1.)));
  vec3 along = head - tail;
  float len = max(length(along), 1e-4);
  along /= len;
  vec3 side = normalize(cross(along, head));
  float width = STYLE == 0 ? .0055 : STYLE == 1 ? .0048 : STYLE == 2 ? .0085 : .0022;
  vec3 at = mix(tail - along * width, head + along * width, position.x + .5) + side * position.y * width * 2.;
  vUv = vec2(position.x + .5, position.y * 2.);
  vFade = smoothstep(0., .15, t) * (1. - smoothstep(.65, 1., t)) * iTo.w;
  gl_Position = projectionMatrix * viewMatrix * vec4(cameraPosition + normalize(at) * 20000., 1.);
  if (len < 2e-4) gl_Position = vec4(0., 0., 2., 0.);
  #include <logdepthbuf_vertex>
}`;

const fragmentShader = /* glsl */ `
#include <logdepthbuf_pars_fragment>
in vec2 vUv;
in float vFade;
out vec4 outColor;

void main() {
  #include <logdepthbuf_fragment>
  float across = abs(vUv.y);
  float head = exp(-pow((vUv.x - .92) * 14., 2.) - across * across * 2.);
#if STYLE == 0
  float line = step(across, vUv.x * .7) * vUv.x;
  vec3 color = vec3(1., .9, .55);
#elif STYLE == 1
  float line = step(across, vUv.x * .8) * (.4 + .6 * step(.55, vUv.x));
  vec3 color = vec3(.85, .95, 1.);
  head = step(abs(vUv.x - .92) * 12. + across, 1.);
#elif STYLE == 2
  float line = (1. - smoothstep(.1, 1., across)) * vUv.x * (.7 + .3 * sin(vUv.x * 31.));
  vec3 color = vec3(1., .95, .85);
#else
  float line = exp(-across * across * 5.) * vUv.x * vUv.x;
  vec3 color = vec3(.9, .95, 1.1) * 1.6;
#endif
  outColor = vec4(color * clamp(line + head, 0., 1.) * vFade, 1);
}`;

export function createMeteors(style: StyleId) {
  const geometry = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(1, 1) as never);
  const from = new THREE.InstancedBufferAttribute(new Float32Array(MAX_METEORS * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const to = new THREE.InstancedBufferAttribute(new Float32Array(MAX_METEORS * 4), 4).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('iFrom', from);
  geometry.setAttribute('iTo', to);
  geometry.instanceCount = 0;
  const material = shader({
    defines: styleDefines(style),
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 0.5;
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
    update(meteors: readonly Meteor[], brightness: number) {
      const count = brightness > 0 ? Math.min(meteors.length, MAX_METEORS) : 0;
      geometry.instanceCount = count;
      mesh.visible = count > 0;
      for (let i = 0; i < count; i++) {
        const meteor = meteors[i]!;
        from.setXYZW(i, meteor.from.x, meteor.from.y, meteor.from.z, meteor.age);
        to.setXYZW(i, meteor.to.x, meteor.to.y, meteor.to.z, brightness);
      }
      if (count > 0) from.needsUpdate = to.needsUpdate = true;
    },
  };
}
