import { COMMON } from './glsl';
import { fullScreenTriangle, shader, type Lighting } from './material';

export function createSky(lighting: Lighting) {
  const sky = fullScreenTriangle(
    shader({
      uniforms: { ...lighting },
      // 深度の向き (通常・反転・対数) に左右されないよう、深度を使わずに最初に描く
      depthTest: false,
      depthWrite: false,
      vertexShader: /* glsl */ `
        out vec3 vDir;
        void main() {
          vec3 ray = vec3(position.x / projectionMatrix[0][0], position.y / projectionMatrix[1][1], -1.);
          vDir = transpose(mat3(viewMatrix)) * ray;
          gl_Position = vec4(position.xy, 0., 1.);
        }`,
      fragmentShader: /* glsl */ `
        ${COMMON}
        in vec3 vDir;
        out vec4 outColor;
        void main() {
          vec3 d = normalize(vDir);
          float disc = smoothstep(.9993, .9994, dot(d, sunDir)) * 1.2;
          outColor = vec4(skyColor(d) + sunColor * disc, 1);
        }`,
    }),
  );
  sky.renderOrder = -1;
  return sky;
}
