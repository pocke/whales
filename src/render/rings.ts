import * as THREE from 'three';
import { RING_LIFE, type Ring, type RingKind } from '../sim/chorus';
import { COMMON } from './glsl';
import { shader, type Lighting } from './material';
import { RIFT_CLIP_PARS } from './riftClip';
import { styleDefines, type StyleId } from './style';

const KINDS: RingKind[] = ['call', 'reply', 'toward', 'distant'];

/** 広がりきったときの半径 (m)。遠くの声は、画面で小さくなりすぎないように距離でも広げる */
export function ringReach(kind: RingKind, length: number, distance: number): number {
  if (kind === 'call') return length * 4;
  if (kind === 'toward') return length * 2.6;
  return Math.max(length * (kind === 'reply' ? 3 : 2), distance * (kind === 'reply' ? 0.11 : 0.045));
}

/** call と toward はプレイヤーを中心に広がる */
export const ringsWithoutPlayer = (rings: readonly Ring[]) =>
  rings.filter((ring) => ring.kind !== 'call' && ring.kind !== 'toward');

const vertexShader = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
in vec4 iPlace, iRing;
out vec2 vUv;
out vec3 vWorld;
flat out vec4 vRing;

void main() {
  vec2 corner = position.xy;
  float kind = iRing.y, radius = iPlace.w;
  vec3 world = iPlace.xyz;
  vec4 view;
  if (kind == 2.) {
    world += vec3(corner.x, 0., corner.y) * radius;
    view = viewMatrix * vec4(world, 1.);
  } else {
    view = viewMatrix * vec4(world, 1.);
    view.xy += corner * radius;
  }
  vUv = corner;
  // 裂け目で画素ごとに切るので、板の上の実際の位置を渡す
  vWorld = cameraPosition + view.xyz * mat3(viewMatrix);
  vRing = iRing;
  gl_Position = projectionMatrix * view;
  #include <logdepthbuf_vertex>
}`;

const fragmentShader = /* glsl */ `
#include <logdepthbuf_pars_fragment>
${COMMON}
${RIFT_CLIP_PARS}
in vec2 vUv;
in vec3 vWorld;
flat in vec4 vRing;
out vec4 outColor;

/** d が at にある線。画面で width ピクセルより細くしない */
float band(float d, float at, float width, float px) {
  float half_ = max(width, px);
  return 1. - smoothstep(half_ * .5, half_, abs(d - at));
}

void main() {
  #include <logdepthbuf_fragment>
  float age = vRing.x, kind = vRing.y;
  float d = length(vUv);
  float angle = atan(vUv.y, vUv.x);
  // 方向を示す弧は寝かせて描くので、太くしないと線にしか見えない
  float px = max(fwidth(d) * 1.5, kind == 2. ? .09 : 0.);
  vec3 tint = kind == 1. || kind == 2. ? vec3(1., .66, .26) : vec3(.62, .93, 1.);
  vec3 color = tint * (.55 + .45 * (sunColor + ambientColor));
#if STYLE == 0
  float alpha = band(d, .9, .028, px) * .85 + band(d, .72, .012, px) * .5;
#elif STYLE == 1
  float side = .5236;
  float polygon = d * cos(mod(angle, side) - side * .5);
  float alpha = band(polygon, .88, .036, px) * .85;
#elif STYLE == 2
  float wobbly = d + (noise3(vec3(vUv * 3.5, age * 2.)) - .5) * .16;
  float body = 1. - smoothstep(.03, .17, abs(wobbly - .82));
  float alpha = body * .42 + band(wobbly, .86, .02, px) * .38;
  color = mix(color, color * vec3(.8, .9, 1.1), noise3(vec3(vUv * 6., 1.)));
#else
  float alpha = exp(-pow((d - .88) / max(.05, px), 2.)) * .5 + exp(-pow((d - .8) / .14, 2.)) * .12;
#endif
  if (kind == 2.) alpha *= smoothstep(.82, .97, cos(angle - vRing.z));
  // 自分の声の輪はカメラのそばを通るので、淡くする
  if (kind == 0.) alpha *= .55;
  if (kind == 2.) alpha = min(alpha * 1.4, .9);
  if (kind == 3.) alpha *= .55;
  alpha *= smoothstep(0., .06, age) * (1. - smoothstep(.45, 1., age)) * step(d, 1.);
  if (alpha < .004 || riftKept(vWorld) < 0.) discard;
  outColor = vec4(applyFog(color, mix(cameraPosition, vWorld, .35)), alpha);
}`;

export function createRings(lighting: Lighting, style: StyleId) {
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
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.visible = false;

  let array = new Float32Array(0);
  let buffer: THREE.InstancedInterleavedBuffer | undefined;
  const allocate = (capacity: number) => {
    array = new Float32Array(capacity * 8);
    buffer = new THREE.InstancedInterleavedBuffer(array, 8).setUsage(THREE.DynamicDrawUsage);
    ['iPlace', 'iRing'].forEach((name, i) => geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(buffer!, 4, i * 4)));
  };
  allocate(1);

  return {
    object: mesh,
    /** renderer の warmUp に渡すメッシュ */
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
    draw(rings: readonly Ring[], time: number, origin: { x: number; z: number }, eye: { x: number; y: number; z: number }) {
      if (array.length < rings.length * 8) allocate(rings.length);
      let count = 0;
      for (const ring of rings) {
        const age = (time - ring.start) / RING_LIFE;
        if (age < 0 || age >= 1) continue;
        const x = ring.position.x - origin.x;
        const { y } = ring.position;
        const z = ring.position.z - origin.z;
        const reach = ringReach(ring.kind, ring.length, Math.hypot(x - eye.x, y - eye.y, z - eye.z));
        const at = count++ * 8;
        array[at] = x;
        array[at + 1] = y;
        array[at + 2] = z;
        array[at + 3] = reach * (0.15 + 0.85 * (1 - (1 - age) ** 2));
        array[at + 4] = age;
        array[at + 5] = KINDS.indexOf(ring.kind);
        array[at + 6] = ring.bearing;
      }
      geometry.instanceCount = count;
      mesh.visible = count > 0;
      if (count > 0) buffer!.needsUpdate = true;
    },
  };
}
