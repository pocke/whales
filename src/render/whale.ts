import * as THREE from 'three';
import { swimAmplitude } from '../sim/flight';
import { clamp } from '../sim/math';
import type { World } from '../sim/world';
import type { MeshData } from '../whale/surfaceNets';
import { COMMON } from './glsl';
import { shader, type Lighting } from './material';
import { orientWhale } from './orientation';

const vertexShader = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
uniform float swimPhase, swimAmplitude, turnBend;
out vec3 vObject, vNormal, vWorld;
void main() {
  vec3 p = position, n = normal;
  // 尾に近いほど大きい縦の波。法線はせん断の逆転置で合わせる
  float k = clamp((3. - p.x) / 10., 0., 1.);
  float a = swimAmplitude * k * k;
  float wave = swimPhase + p.x * .28;
  float da = (k > 0. && k < 1. ? swimAmplitude * 2. * k * -.1 : 0.) * sin(wave) + a * .28 * cos(wave);
  p.y += a * sin(wave);
  n.x -= da * n.y;
  // 旋回中は頭と尾を内側へ曲げる
  p.z += turnBend * position.x * position.x / 50.;
  n.x -= turnBend * position.x / 25. * n.z;
  float flipper = smoothstep(1.4, 5., abs(p.z)) * step(-1.5, p.x);
  p.y += flipper * (.9 * sin(swimPhase * .5 + .6) + .25);

  vObject = position;
  vNormal = mat3(modelMatrix) * normalize(n);
  vec4 world = modelMatrix * vec4(p, 1.);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
  #include <logdepthbuf_vertex>
}`;

const fragmentShader = /* glsl */ `
#include <logdepthbuf_pars_fragment>
${COMMON}
in vec3 vObject, vNormal, vWorld;
out vec4 outColor;

float groove(vec3 q) {
  float area = smoothstep(-.25, -.6, q.y) * smoothstep(-1.2, .6, q.x) * smoothstep(7., 6.2, q.x) * step(abs(q.z), 1.62);
  return -area * .004 * smoothstep(.25, 1., abs(sin(atan(q.z, -q.y) * 11.)));
}

void main() {
  #include <logdepthbuf_fragment>
  vec3 N = normalize(vNormal), V = normalize(cameraPosition - vWorld);
  vec3 q = vObject;
  {
    vec3 dx = dFdx(vWorld), dy = dFdy(vWorld);
    float b = groove(q);
    float bx = dFdx(b), by = dFdy(b);
    vec3 r1 = cross(dy, N), r2 = cross(N, dx);
    float det = dot(dx, r1);
    float fade = exp(-length(cameraPosition - vWorld) / 90.);
    if (abs(det) > 1e-9) N = normalize(abs(det) * N - fade * sign(det) * (bx * r1 + by * r2));
  }
  float flip = smoothstep(1.55, 1.9, abs(q.z)) * step(-1.8, q.x);
  float fluke = step(q.x, -6.5) * step(.35, abs(q.z));
  float nz = fbm3(q * vec3(.7, 1.3, 1.3), 3);

  // 背と腹の塗り分け
  float line = q.y + .42 + (q.x > 0. ? -.02 * q.x : .05 * q.x) + (nz - .5) * .8;
  float belly = 1. - smoothstep(-.05, .05, line);
  belly *= smoothstep(-5.5, -3., q.x);
  float under = smoothstep(.15, -.15, normalize(vNormal).y);
  belly = mix(belly, clamp(under + smoothstep(.55, .62, nz), 0., 1.), flip);
  belly = mix(belly, under * .9, fluke);
  vec3 top = lin(vec3(.20, .36, .55)), bottom = lin(vec3(.95, .95, .92));
  vec3 color = mix(top, bottom, belly);
  color *= .92 + .16 * nz;
  color = mix(color, lin(vec3(.6, .74, .84)), smoothstep(.7, .72, noise3(q * 2.3)) * smoothstep(.2, .9, q.y) * .7);
  float throat = smoothstep(-.3, -.6, q.y) * smoothstep(-1.2, .6, q.x) * smoothstep(7., 6.2, q.x) * (1. - flip);
  color *= 1. - throat * .45 * smoothstep(.9, .99, 1. - abs(sin(atan(q.z, -q.y) * 11. * .5)));

  // 口と目
  float mouthLine = -.30 - .05 * (q.x - 4.) + .12 * sin((q.x - 4.) * 1.1);
  float mouth = smoothstep(.045, .015, abs(q.y - mouthLine)) * step(3.9, q.x) * (1. - flip);
  color *= 1. - .65 * mouth;
  vec2 ed = vec2(q.x - 3.75, q.y + .22);
  float er = length(ed * vec2(.85, 1.));
  float side = step(.5, abs(q.z)) * (1. - flip);
  float R = .17;
  color = mix(color, bottom * .75, side * smoothstep(R * 1.7, R * 1.5, er) * .8);
  float eye = side * smoothstep(R, R * .88, er);
  color = mix(color, vec3(.008), eye);
  float highlight = side * smoothstep(R * .36, R * .26, length(ed - vec2(R * .3, R * .35)));

  float l = dot(N, sunDir);
  float toon = smoothstep(.02, .12, l) * .7 + smoothstep(.5, .62, l) * .3;
  color *= sunColor * toon * .85 + ambientColor * mix(.75, 1.05, N.y * .5 + .5);
  float rim = pow(1. - max(dot(N, V), 0.), 3.);
  color += skyColor(vec3(0., .3, .95)) * smoothstep(.35, .5, rim) * .28;
  color = mix(color, sunColor * .4 + ambientColor * .5, eye * highlight);
  outColor = vec4(applyFog(color, vWorld), 1);
}`;

export function createWhaleView(lighting: Lighting) {
  const motion = { swimPhase: { value: 0 }, swimAmplitude: { value: 1 }, turnBend: { value: 0 } };
  const mesh = new THREE.Mesh(
    new THREE.BufferGeometry(),
    shader({ uniforms: { ...lighting, ...motion }, vertexShader, fragmentShader }),
  );
  mesh.frustumCulled = false;
  mesh.visible = false;
  return {
    mesh,
    setMesh(data: MeshData) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
      geometry.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
      geometry.setIndex(new THREE.BufferAttribute(data.indices, 1));
      mesh.geometry.dispose();
      mesh.geometry = geometry;
      mesh.visible = true;
    },
    update(world: World) {
      const { whale } = world;
      mesh.position.set(whale.position.x, whale.position.y, whale.position.z);
      orientWhale(mesh, whale);
      motion.swimPhase.value = whale.swimPhase;
      motion.swimAmplitude.value = swimAmplitude(whale.speed);
      motion.turnBend.value = clamp(whale.yawRate, -0.6, 0.6) * 0.7;
    },
  };
}
