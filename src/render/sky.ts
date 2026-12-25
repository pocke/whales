import * as THREE from 'three';
import { createRebuildCheck, shadowMap } from '../sim/cloudMaps';
import { cloudSpaceOffset } from '../sim/clouds';
import { smoothstep } from '../sim/math';
import { daylight } from '../sim/timeLight';
import { cloudDensityAt, type World } from '../sim/world';
import { COMMON } from './glsl';
import { applyDaylight, FULL_SCREEN_VERTEX, fullScreenTriangle, shader, type Lighting } from './material';
import { skyBakeSource } from './skyBake';
import { styleDefines, type StyleId } from './style';

/** 空を焼き直すまでの時刻の差 (時間)。0.004 時間は実時間の 0.2 秒 */
const REBAKE_HOURS = 0.004;
const SHADOW_SIZE = 24_000;
const SHADOW_TEXELS = 256;
/** 天の北極の向き (緯度 35°) */
const POLE = new THREE.Vector3(0, Math.sin((35 * Math.PI) / 180), -Math.cos((35 * Math.PI) / 180));

const fragmentShader = /* glsl */ `
${COMMON}
uniform vec3 trueSun, moonDir, sunDiscColor;
uniform float night, moonStrength, twinkleTime;
uniform mat3 starRotation;
in vec3 vDir;
out vec4 outColor;

/** 立方体の面を格子に分け、ます目ごとに星を 1 つまで置く */
vec3 stars(vec3 d, float pixel) {
  vec3 a = abs(d);
  int face = a.x > a.y && a.x > a.z ? 0 : a.y > a.z ? 1 : 2;
  vec3 v = face == 0 ? d.yzx : face == 1 ? d.zxy : d;
  float cells = STYLE == 3 ? 110. : STYLE == 2 ? 36. : 48.;
  vec2 p = (v.xy / abs(v.z) * .5 + .5) * cells;
  ivec2 cell = ivec2(floor(p));
  ivec3 key = ivec3(cell, face * 2 + (v.z > 0. ? 1 : 0));
  float chance = hash3(key);
  if (chance > (STYLE == 3 ? .16 : .13)) return vec3(0.);
  float h = hash3(key + 17), h2 = hash3(key + 41);
  // ます目の端で切れないように、中心を内側に寄せる
  vec2 offset = (fract(p) - .5 - (vec2(h, h2) - .5) * .5) * 2. / cells;
  float twinkle = .78 + .22 * sin(twinkleTime * (1.5 + 3. * h) + 40. * h2);
  float dist = length(offset);
#if STYLE == 0
  float big = step(.9, h2);
  float radius = max((.0026 + .0022 * h) * (1. + big * .8), pixel * 1.1);
  float shape = smoothstep(radius, radius * .45, dist);
  vec2 q = abs(offset) / (radius * 3.2);
  shape = max(shape, big * smoothstep(1., .2, sqrt(q.x) + sqrt(q.y)) * .9);
  return mix(vec3(1., .86, .5), vec3(.85, .93, 1.), h) * shape * twinkle * (.6 + .5 * h);
#elif STYLE == 1
  float radius = max(.0034 + .003 * h * h, pixel * 1.4);
  vec2 q = abs(offset);
  float shape = smoothstep(radius, radius - pixel, q.x + q.y);
  return mix(vec3(1., .9, .62), vec3(.75, .9, 1.), step(.5, h2)) * shape * twinkle * (.6 + .5 * h);
#elif STYLE == 2
  float radius = max(.005 + .006 * h * h, pixel * 1.5);
  float bleed = noise3(d * 260.) - .5;
  float t = dist / radius + bleed * .7;
  float shape = smoothstep(.65, .25, t) * .8 + exp(-t * t * 1.6) * .3;
  return mix(vec3(1., .93, .75), vec3(.82, .9, 1.), h2) * shape * mix(1., twinkle, .5) * (.45 + .4 * h);
#else
  float radius = max(.0009 + .0006 * h, pixel * .8);
  float shape = smoothstep(radius, radius * .2, dist);
  float brightness = .12 + 2.2 * pow(h2, 7.);
  return mix(vec3(1., .82, .66), vec3(.72, .82, 1.), h) * shape * brightness * mix(1., twinkle, .6);
#endif
}

vec4 moon(vec3 d, float pixel) {
  float size = STYLE == 3 ? .017 : .03;
  if (dot(d, moonDir) < .99) return vec4(0.);
  vec3 right = normalize(cross(vec3(0., 1., 0.), moonDir));
  vec2 p = vec2(dot(d, right), dot(d, cross(moonDir, right))) / size;
  float edge = max(pixel / size, STYLE == 2 ? .16 : .03);
#if STYLE == 1
  // 八角形を、明るい面と暗い面に分ける
  vec2 q = abs(p);
  float r = max(max(q.x, q.y), (q.x + q.y) * .7071);
  float disc = smoothstep(1., 1. - edge, r);
  vec3 color = vec3(.92, .94, .86) * (p.x + p.y * .6 > .25 ? 1. : .72);
  return vec4(color, disc);
#elif STYLE == 3
  float disc = smoothstep(1., 1. - edge, length(p));
  float sea = fbm3(vec3(p * 2.1, 3.), 4);
  vec3 color = vec3(1.5, 1.55, 1.65) * mix(.55, 1., smoothstep(.38, .62, sea)) * (1. - .18 * dot(p, p));
  return vec4(color, disc);
#else
  // 三日月。欠けた側はうっすら見せる
  float wobble = STYLE == 2 ? (noise3(vec3(p * 4., 1.)) - .5) * .2 : 0.;
  float disc = smoothstep(1., 1. - edge, length(p) + wobble);
  float cut = smoothstep(1. - edge, 1. + edge, length(p - vec2(.55, .3)) + wobble);
  return vec4(vec3(1., .93, .68) * 1.05, disc * mix(.14, 1., cut));
#endif
}

void main() {
  vec3 d = normalize(vDir);
  float pixel = length(fwidth(d)) * .7;
  vec3 color = skyColor(d);
  float horizon = smoothstep(-.005, .012, d.y);

  if (night > 0.) {
    vec3 s = starRotation * d;
    float visible = night * night * smoothstep(.02, .22, d.y);
    color += stars(s, pixel) * visible;
#if STYLE == 3
    float band = exp(-pow(dot(s, normalize(vec3(.3, .5, .8))) * 4.5, 2.));
    color += vec3(.012, .015, .028) * band * visible * smoothstep(.3, .75, fbm3(s * 9., 4));
#endif
  }

  vec4 m = moon(d, pixel);
  color = mix(color, m.rgb, m.a * moonStrength * horizon);

  float toSun = dot(d, trueSun);
#if STYLE == 3
  color += sunDiscColor * smoothstep(.99995, .99998, toSun) * 30. * horizon;
#else
  color += sunDiscColor * smoothstep(.9993, .9994, toSun) * 1.2 * horizon;
#endif
  outColor = vec4(mix(color, cloudFogColor, cameraCloud), 1);
}`;

/** 空の描画と、時刻から決まる光 (lighting) の更新を受け持つ */
export function createSky(lighting: Lighting, style: StyleId) {
  const realistic = style === 'realistic';
  const bake = skyBakeSource(style);
  const target = new THREE.WebGLRenderTarget(bake.size.width, bake.size.height, {
    type: THREE.HalfFloatType,
    wrapS: THREE.RepeatWrapping,
    depthBuffer: false,
  });
  lighting.skyTex.value = target.texture;

  const shared = {
    trueSun: { value: new THREE.Vector3() },
    moonDir: { value: new THREE.Vector3() },
    night: { value: 0 },
  };
  const baking = {
    ...shared,
    dusk: { value: 0 },
    morning: { value: 0 },
    elevation: { value: 0 },
  };
  const bakeScene = new THREE.Scene().add(
    fullScreenTriangle(
      shader({
        uniforms: baking,
        defines: bake.defines,
        depthTest: false,
        depthWrite: false,
        vertexShader: FULL_SCREEN_VERTEX,
        fragmentShader: bake.fragmentShader,
      }),
    ),
  );
  const bakeCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const view = {
    ...shared,
    sunDiscColor: { value: new THREE.Color() },
    moonStrength: { value: 0 },
    twinkleTime: { value: 0 },
    starRotation: { value: new THREE.Matrix3() },
  };
  const sky = fullScreenTriangle(
    shader({
      uniforms: { ...lighting, ...view },
      defines: styleDefines(style),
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
      fragmentShader,
    }),
  );
  sky.renderOrder = -1;

  const shadows = new THREE.DataTexture(
    new Uint8Array(SHADOW_TEXELS * SHADOW_TEXELS),
    SHADOW_TEXELS,
    SHADOW_TEXELS,
    THREE.RedFormat,
  );
  shadows.magFilter = shadows.minFilter = THREE.LinearFilter;
  lighting.cloudShadowMap.value = shadows;
  const shadowOutdated = createRebuildCheck(2000);
  const shadowCenter = { x: 0, z: 0 };

  const rotation = new THREE.Matrix4();
  let world: World;
  let bakedHour = NaN;
  let listening = false;

  return {
    mesh: sky,
    update(state: World) {
      world = state;
    },
    prepare(renderer: THREE.WebGLRenderer, camera: THREE.Camera) {
      const { hour } = world.clock;
      const light = daylight(hour, realistic);
      applyDaylight(lighting, light);
      lighting.fogParams.value.y = realistic ? 0.02 + 0.07 * smoothstep((light.sun.y - 0.12) / 0.38) : 0;
      // 写実の雲はレイマーチングが白くするので、霧では重ねない
      lighting.cameraCloud.value = realistic ? 0 : cloudDensityAt(world, camera.position);

      shared.trueSun.value.set(light.sun.x, light.sun.y, light.sun.z);
      shared.moonDir.value.set(light.moon.x, light.moon.y, light.moon.z);
      shared.night.value = light.night;
      baking.dusk.value = light.dusk;
      baking.morning.value = light.morning;
      baking.elevation.value = light.sun.y;
      view.sunDiscColor.value.setRGB(...light.sunDiscColor);
      view.moonStrength.value = 0.25 + 0.75 * light.night;
      view.twinkleTime.value = world.time;
      view.starRotation.value.setFromMatrix4(rotation.makeRotationAxis(POLE, (-hour / 24) * Math.PI * 2));

      const offset = cloudSpaceOffset(world.origin, world.clock.weatherSeconds);
      const x = camera.position.x + offset.x;
      const z = camera.position.z + offset.z;
      if (shadowOutdated(x, z, world.clouds.revision, performance.now() / 1000)) {
        shadows.image.data = shadowMap(world.clouds, x, z, SHADOW_SIZE, SHADOW_TEXELS);
        shadows.needsUpdate = true;
        shadowCenter.x = x;
        shadowCenter.z = z;
      }
      lighting.cloudShadowFrame.value.set(
        shadowCenter.x - SHADOW_SIZE / 2 - offset.x,
        shadowCenter.z - SHADOW_SIZE / 2 - offset.z,
        1 / SHADOW_SIZE,
        light.shadow,
      );

      if (!listening) {
        listening = true;
        renderer.domElement.addEventListener('webglcontextrestored', () => (bakedHour = NaN));
      }
      const apart = Math.abs(hour - bakedHour);
      if (!(Math.min(apart, 24 - apart) < REBAKE_HOURS)) {
        bakedHour = hour;
        const current = renderer.getRenderTarget();
        renderer.setRenderTarget(target);
        renderer.render(bakeScene, bakeCamera);
        renderer.setRenderTarget(current);
      }
    },
  };
}
