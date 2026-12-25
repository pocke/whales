import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { CLOUD_FADE, CLOUD_REPLACE_STEP, CLOUD_VIEW_RADIUS, cloudsAround } from '../sim/clouds';
import type { World } from '../sim/world';
import { COMMON } from './glsl';
import { shader, type Lighting } from './material';

const CAPACITY = 900;

export function createClouds(lighting: Lighting) {
  const sphere = new THREE.IcosahedronGeometry(1, 5);
  // 法線と uv を残すと、面の境目の頂点が共有されない
  sphere.deleteAttribute('normal');
  sphere.deleteAttribute('uv');
  const geometry = mergeVertices(sphere);
  // noiseSeed は原点を移動しても変わらないワールド座標から作る
  const seed = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * 3), 3);
  geometry.setAttribute('noiseSeed', seed);
  const mesh = new THREE.InstancedMesh(
    geometry,
    shader({
      uniforms: { ...lighting },
      vertexShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        ${COMMON}
        in vec3 noiseSeed;
        out vec3 vWorld, vNormal, vNoise;
        out float vHeight;
        void main() {
          float far = length(instanceMatrix[3].xyz - cameraPosition);
          float size = instanceMatrix[0][0];
          float radius = size * max(1. - smoothstep(${CLOUD_FADE.start}., ${CLOUD_FADE.end}., far), 1e-3);
          vec3 local = position * radius;
          local.y *= .82;
          float bulge = fbm3((position * size * vec3(1., .82, 1.) + noiseSeed) / (size * .55), 3) - .45;
          local += position * bulge * radius * .55;
          local.y = max(local.y, -radius * .4 + (local.y + radius * .4) * .12);
          vWorld = local + instanceMatrix[3].xyz;
          vNoise = local + noiseSeed;
          vNormal = position;
          vHeight = (local.y / radius + .4) / 1.2;
          gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.);
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader: /* glsl */ `
        #include <logdepthbuf_pars_fragment>
        ${COMMON}
        in vec3 vWorld, vNormal, vNoise;
        in float vHeight;
        out vec4 outColor;
        void main() {
          #include <logdepthbuf_fragment>
          vec3 V = normalize(cameraPosition - vWorld);
          vec3 N = normalize(normalize(vNormal) + .55 * (vec3(fbm3(vNoise / 30., 3), fbm3(vNoise / 30. + 9., 3), fbm3(vNoise / 30. + 21., 3)) - .45));
          float l = dot(N, sunDir) * .5 + .5;
          l = mix(smoothstep(.42, .56, l), l, .35);
          float g = clamp(vHeight * 1.3, 0., 1.);
          l *= mix(.45, 1., g);
          vec3 color = vec3(.95) * (sunColor * l * .85 + ambientColor * mix(.75, 1., g));
          color += sunColor * pow(max(dot(-V, sunDir), 0.), 4.) * .25;
          outColor = vec4(applyFog(color, vWorld), 1);
        }`,
    }),
    CAPACITY,
  );
  mesh.frustumCulled = false;

  let placedAt = '';
  return {
    mesh,
    update(world: World) {
      const x = world.origin.x + world.whale.position.x;
      const z = world.origin.z + world.whale.position.z;
      const key = [Math.floor(x / CLOUD_REPLACE_STEP), Math.floor(z / CLOUD_REPLACE_STEP), world.origin.x, world.origin.z].join();
      if (key === placedAt) return;
      placedAt = key;
      const puffs = cloudsAround(x, z, CLOUD_VIEW_RADIUS).slice(0, CAPACITY);
      const matrix = new THREE.Matrix4();
      puffs.forEach((puff, i) => {
        matrix.makeScale(puff.radius, puff.radius, puff.radius);
        matrix.setPosition(puff.x - world.origin.x, puff.y, puff.z - world.origin.z);
        mesh.setMatrixAt(i, matrix);
        seed.setXYZ(i, puff.x % 1000, puff.y, puff.z % 1000);
      });
      mesh.count = puffs.length;
      mesh.instanceMatrix.needsUpdate = true;
      seed.needsUpdate = true;
    },
  };
}
