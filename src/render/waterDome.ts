import * as THREE from 'three';
import { waveHeight } from '../sim/terrainWaves';
import type { WaterFx } from '../sim/waterFx';
import { COMMON } from './glsl';
import { shader, type Lighting } from './material';
import { RIFT_CLIP_PARS } from './riftClip';
import { instances, ringGrid, show } from './splashGeometry';
import { styleDefines, type StyleId } from './style';

const DOMES = 4;

const vertexShader = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
${COMMON}
/** x: 一周の中の位置、y: 中心 0 から縁 1 */
in vec3 grid;
/** xyz: 中心と波の高さ、w: 半径 */
in vec4 iAt;
/** x: 盛り上がりの高さ、y: 膜の薄さ、z: 濃さ */
in vec4 iLook;
out vec3 vWorld, vNormal;
out float vRise, vThin, vAlpha, vRim;

void main() {
  float a = grid.x * 6.2832;
  float r = grid.y * 1.6;
  vec2 dir = vec2(cos(a), sin(a));
  float ragged = 1. + (noise3(vec3(dir * 2.3, waterTime * 2.5)) - .5) * .5;
  float rise = exp(-r * r * 2.2) * ragged;
  float height = iLook.x * rise;
  float slope = -4.4 * r * height / iAt.w;
  // 低い盛り上がりは映り込みの変化が小さいので、陰影は実際より急にする
  vNormal = normalize(vec3(-dir.x * slope * 1.8, 1., -dir.y * slope * 1.8));
  vec3 world = iAt.xyz + vec3(dir.x * r * iAt.w, .06 + height, dir.y * r * iAt.w);
  vWorld = world;
  vRise = rise;
  vThin = iLook.y;
  vAlpha = iLook.z;
  vRim = grid.y;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.);
  #include <logdepthbuf_vertex>
}`;

const fragmentShader = /* glsl */ `
#include <logdepthbuf_pars_fragment>
${COMMON}
${RIFT_CLIP_PARS}
in vec3 vWorld, vNormal;
in float vRise, vThin, vAlpha, vRim;
out vec4 outColor;

void main() {
  #include <logdepthbuf_fragment>
  vec3 view = normalize(vWorld - cameraPosition);
#if STYLE == 1
  vec3 normal = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
  normal *= sign(normal.y + 1e-4);
#else
  vec3 normal = normalize(vNormal);
#endif
  float fresnel = .03 + .97 * pow(clamp(1. + dot(normal, view), 0., 1.), 4.);
  vec3 mirrored = reflect(view, normal);
  mirrored.y = abs(mirrored.y);
  vec3 white = sunColor * .8 + ambientColor * .85;
  vec3 water = waterMid * waterLight() * 1.3;
  float lit = clamp(dot(normal, sunDir), 0., 1.);
  // 盛り上がりの頂では水が薄い膜になって、光を通して明るく泡立つ
  float film = vThin * smoothstep(.45, .95, vRise);
  float grain = noise3(vec3(vWorld.xz * 2.2, waterTime * 4.));
  float shape = smoothstep(.04, .3, vRise);
#if STYLE == 3
  // 体の上の薄い水は、明るい緑に透ける
  vec3 color = mix(water + waterBright * waterLight() * 1.6 * vRise, skyColor(mirrored), clamp(fresnel + .1, 0., 1.));
  color += sunColor * pow(max(dot(reflect(view, normal), sunDir), 0.), 90.) * 2.5;
  float crest = film * smoothstep(.3, .65, grain);
  // 裾に、押し分けられた水の泡が細く立つ
  float skirt = vThin * (1. - smoothstep(0., .09, abs(vRise - .2))) * smoothstep(.35, .7, grain);
  color = mix(color, white, max(crest, skirt * .8));
  float alpha = max(shape * (.7 + .3 * fresnel), skirt * .8);
#elif STYLE == 0
  vec3 color = mix(water, waterBright * waterLight() * 1.8, step(.55, lit * .7 + vRise * .4));
  float arc = step(.55, vRise) * step(vRise, .78);
  color = mix(color, white * 1.05, max(arc, step(.5, film + grain * .25 - .15)));
  float alpha = step(.1, vRise) * .85;
#elif STYLE == 1
  vec3 color = mix(water, skyColor(mirrored), .35) * (.75 + .6 * lit);
  color = mix(color, white, step(.45, film));
  float alpha = step(.08, vRise) * .9;
#else
  vec3 color = mix(water * 1.2, skyColor(mirrored), .5);
  color = mix(color, white, max(film * smoothstep(.3, .7, grain), (1. - smoothstep(0., .1, abs(vRise - .5 - grain * .2)))) * .8);
  float alpha = shape * (.5 + .25 * grain);
#endif
  alpha *= vAlpha * (1. - smoothstep(.75, 1., vRim));
  if (alpha < .01 || underwaterPixel(vWorld) || riftKept(vWorld) < 0.) discard;
  outColor = vec4(applyFog(color, vWorld), alpha);
}`;

/** 体が破る直前の、丸く盛り上がった水面 */
export function createWaterDome(lighting: Lighting, style: StyleId, fx: WaterFx) {
  const geometry = ringGrid(style === 'lowPoly' ? 14 : 36, style === 'lowPoly' ? 4 : 8, 1);
  const domes = instances(geometry, ['iAt', 'iLook'], DOMES);
  const mesh = new THREE.Mesh(
    geometry,
    shader({
      defines: styleDefines(style),
      uniforms: { ...lighting },
      vertexShader,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.renderOrder = 3;
  return {
    mesh,
    draw(origin: { x: number; z: number }, time: number) {
      const count = Math.min(fx.domes.length, DOMES);
      for (let i = 0; i < count; i++) {
        const d = fx.domes[i]!;
        domes.array.set([d.x - origin.x, waveHeight(d.x, d.z, time), d.z - origin.z, d.radius, d.height, d.thin, d.opacity, 0], i * 8);
      }
      show(mesh, geometry, domes.buffer, count);
    },
  };
}
