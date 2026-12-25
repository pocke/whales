import * as THREE from 'three';
import type { World } from '../sim/world';
import { COMMON } from './glsl';
import { shader, type Lighting } from './material';

// TODO: 地形を作る段階で差し替える仮の海
// 模様は PERIOD ごとに繰り返すので、大きな座標をシェーダーに渡さずに済む
const PERIOD = 8192;

function disc(segments: number, rings: number, radius: number) {
  const positions = [0, 0, 0];
  const indices: number[] = [];
  for (let i = 1; i <= rings; i++) {
    const r = 30 * Math.pow(radius / 30, i / rings);
    for (let a = 0; a < segments; a++) {
      const angle = (a / segments) * Math.PI * 2;
      positions.push(r * Math.cos(angle), 0, r * Math.sin(angle));
    }
  }
  for (let a = 0; a < segments; a++) indices.push(0, 1 + ((a + 1) % segments), 1 + a);
  for (let i = 0; i < rings - 1; i++) {
    for (let a = 0; a < segments; a++) {
      const b = (a + 1) % segments;
      const inner = 1 + i * segments;
      const outer = inner + segments;
      indices.push(inner + a, inner + b, outer + a, inner + b, outer + b, outer + a);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  return geometry;
}

const wrap = (v: number) => ((v % PERIOD) + PERIOD) % PERIOD;

export function createSea(lighting: Lighting) {
  const offset = { value: new THREE.Vector2() };
  const mesh = new THREE.Mesh(
    disc(96, 48, 38000),
    shader({
      uniforms: { ...lighting, patternOffset: offset },
      vertexShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        out vec3 vWorld;
        void main() {
          vWorld = position + vec3(cameraPosition.x, 0., cameraPosition.z);
          gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.);
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader: /* glsl */ `
        #include <logdepthbuf_pars_fragment>
        ${COMMON}
        uniform vec2 patternOffset;
        in vec3 vWorld;
        out vec4 outColor;

        // cell は PERIOD を割り切る長さにする
        float tiled(vec2 p, vec2 cell) {
          vec2 x = p / cell;
          ivec2 i = ivec2(floor(x));
          ivec2 mask = ivec2(${PERIOD}. / cell) - 1;
          vec2 f = fract(x);
          f = f * f * (3. - 2. * f);
          return mix(mix(hash2(i & mask), hash2((i + ivec2(1, 0)) & mask), f.x),
                     mix(hash2((i + ivec2(0, 1)) & mask), hash2((i + ivec2(1, 1)) & mask), f.x), f.y);
        }

        void main() {
          #include <logdepthbuf_fragment>
          vec2 p = vWorld.xz + patternOffset;
          float dist = length(cameraPosition - vWorld);
          vec3 V = normalize(cameraPosition - vWorld);

          float depth = tiled(p, vec2(1024.)) * .6 + tiled(p, vec2(256.)) * .3 + tiled(p, vec2(64.)) * .1;
          depth = smoothstep(.2, .8, depth);
          depth = mix(floor(depth * 4.) / 4., depth, .45);
          vec3 color = mix(lin(vec3(.30, .72, .80)), lin(vec3(.10, .46, .70)), depth);
          color *= sunColor * max(sunDir.y, .15) * .7 + ambientColor * .8;

          float fresnel = min(.02 + .98 * pow(1. - max(V.y, 0.), 5.), .5);
          vec3 r = reflect(-V, vec3(0., 1., 0.));
          color = mix(color, skyColor(r), fresnel);

          float streak = tiled(p, vec2(64., 8.)) * .7 + tiled(p, vec2(16., 4.)) * .3;
          float foam = smoothstep(.73, .78, streak) * smoothstep(.45, .7, tiled(p, vec2(128.)));
          color = mix(color, vec3(.9) * (sunColor * .5 + ambientColor * .7), foam * .55 * exp(-dist / 1500.));

          outColor = vec4(applyFog(color, vWorld), 1);
        }`,
    }),
  );
  mesh.frustumCulled = false;
  return {
    mesh,
    update(world: World) {
      offset.value.set(wrap(world.origin.x + world.time * 3), wrap(world.origin.z + world.time));
    },
  };
}
