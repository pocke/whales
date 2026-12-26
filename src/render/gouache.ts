import * as THREE from 'three';
import { createRandom, wrapAngle } from '../sim/math';
import { FULL_SCREEN_VERTEX, fullScreenTriangle, shader } from './material';

const SIZE = 256;

/**
 * 端がつながる RGBA の模様。R と G は向きの違う筆の跡、B は大きな色むら、A は紙の目。
 * どれも 128 を中心に散る
 */
export function paintPixels(size: number, seed: number) {
  const random = createRandom(seed);
  const pixels = new Uint8ClampedArray(size * size * 4).fill(128);
  const index = (x: number, y: number) => (((y % size) + size) % size) * size + (((x % size) + size) % size);

  for (const [channel, angle] of [[0, 0.55], [1, -0.95]] as const) {
    const count = Math.round((size * size) / 110);
    for (let i = 0; i < count; i++) {
      const cx = random() * size;
      const cy = random() * size;
      const turned = angle + (random() - 0.5) * 0.5;
      const c = Math.cos(turned);
      const s = Math.sin(turned);
      const long = size * (0.05 + 0.07 * random());
      const short = size * (0.012 + 0.012 * random());
      const value = 128 + (random() - 0.5) * 190;
      const wide = Math.ceil(Math.hypot(long * c, short * s));
      const tall = Math.ceil(Math.hypot(long * s, short * c));
      for (let y = -tall; y <= tall; y++) {
        for (let x = -wide; x <= wide; x++) {
          const u = (x * c + y * s) / long;
          const v = (y * c - x * s) / short;
          const inside = 1 - u * u - v * v;
          if (inside <= 0) continue;
          const at = index(Math.floor(cx) + x, Math.floor(cy) + y) * 4 + channel;
          // 穂先の筋。筆の幅の中で濃さが割れる
          const bristle = 1 + 0.18 * Math.sin(v * 11 + i);
          pixels[at] += (value * bristle - pixels[at]!) * Math.min(1, inside * 4);
        }
      }
    }
  }

  const noise = (channel: number, octaves: readonly (readonly [number, number])[]) => {
    const value = new Float32Array(size * size);
    for (const [cells, strength] of octaves) {
      const lattice = Float32Array.from({ length: cells * cells }, () => random() - 0.5);
      const corner = (x: number, y: number) => lattice[(y % cells) * cells + (x % cells)]!;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const px = (x * cells) / size;
          const py = (y * cells) / size;
          const ix = Math.floor(px);
          const iy = Math.floor(py);
          const fx = (px - ix) ** 2 * (3 - 2 * (px - ix));
          const fy = (py - iy) ** 2 * (3 - 2 * (py - iy));
          const low = corner(ix, iy) * (1 - fx) + corner(ix + 1, iy) * fx;
          const high = corner(ix, iy + 1) * (1 - fx) + corner(ix + 1, iy + 1) * fx;
          value[y * size + x] += (low * (1 - fy) + high * fy) * strength;
        }
      }
    }
    for (let i = 0; i < value.length; i++) pixels[i * 4 + channel] = 128 + value[i]! * 255;
  };
  noise(2, [[5, 0.9], [11, 0.45]]);
  noise(3, [[128, 0.6], [64, 0.35], [17, 0.25]]);
  return pixels;
}

/** 模様を読む周期 (1100, 420, 300, 90) の公倍数。ここで折り返しても模様は飛ばない */
const SHIFT_PERIOD = 69300;

/**
 * 模様は画面に貼るので、向きを変えた分だけずらして、景色に塗った絵の具のように付いてこさせる。
 * 向きの差を積み上げるので、方位の ±π やズームで飛ばない
 */
export function createPaintShift() {
  const shift = { x: 0, y: 0 };
  let last: { yaw: number; pitch: number } | null = null;
  return (forward: { x: number; y: number; z: number }, focal: number) => {
    const yaw = Math.atan2(forward.z, forward.x);
    const pitch = Math.asin(Math.max(-1, Math.min(1, forward.y)));
    if (last) {
      // 真上や真下の近くは方位が急に回るので、画面の動きに合わせて弱める
      const turned = wrapAngle(yaw - last.yaw) * Math.cos(pitch);
      shift.x = (shift.x + turned * focal) % SHIFT_PERIOD;
      shift.y = (shift.y + (pitch - last.pitch) * focal) % SHIFT_PERIOD;
    }
    last = { yaw, pitch };
    return shift;
  };
}

const fragmentShader = /* glsl */ `
uniform sampler2D colorMap, depthMap, paintMap;
uniform vec4 depthParams;
uniform vec2 shift;
uniform bool light;
in vec2 vUv;
out vec4 outColor;

/** 視線の奥行きの逆数。平らな面では画面上で直線になるので、2 階差分が面の切れ目だけを拾う */
float nearness(ivec2 p) {
  // 画面の外を読むと 0 が返り、画面の端が面の切れ目に見える
  float d = texelFetch(depthMap, clamp(p, ivec2(0), textureSize(depthMap, 0) - 1), 0).r;
#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
  return 1. / max(exp2(d * depthParams.z) - 1., 1.);
#else
  return (d + depthParams.x) / depthParams.y;
#endif
}

void main() {
  vec2 size = vec2(textureSize(colorMap, 0));
  // 模様と縁の太さは、画面の高さ 720 画素を基準にする
  float scale = size.y / 720.;
  vec2 at = gl_FragCoord.xy / scale + shift;
  vec4 wide = texture(paintMap, at / 1100. + .37);

  // 色紙を手で切ったように、輪郭をわずかに揺らす
  vec2 fray = light ? vec2(0.) : vec2(texture(paintMap, at / 90.).b, texture(paintMap, at.yx / 90. + .5).b) - .5;
  vec2 uv = vUv + fray * 5. * scale / size;
  vec4 source = texture(colorMap, uv);
  float alpha = max(source.a, 1e-3);
  vec3 color = source.rgb / alpha;

  // 色数を減らす。明るさを段にして、境目は色むらで揺らす
  float luma = sqrt(max(dot(color, vec3(.3, .6, .1)), 1e-5));
  float tone = luma * 9. + (wide.b - .5) * .5;
  // 段の境目は 1 画素ぶんぼかして、点滅させない
  float soft = clamp(fwidth(tone), 1e-4, .5);
  float level = (floor(tone) + smoothstep(.5 - soft, .5 + soft, fract(tone))) / 9.;
  float stepped = mix(luma, max(level, .03), .55);
  color *= (stepped * stepped) / (luma * luma);
  color *= vec3(1.04, 1., .93) * (1. + (wide.b - .5) * vec3(.2, .02, -.2));

  ivec2 p = ivec2(uv * size);
  float here = nearness(p);
  int near = max(int(2. * scale + .5), 1), drop = near * 3;
  float around = nearness(p + ivec2(near, 0)) + nearness(p - ivec2(near, 0))
    + nearness(p + ivec2(0, near)) + nearness(p - ivec2(0, near));
  float bend = (around - 4. * here) / max(here, 1e-7);
  // 手前の紙が、右下の奥の紙へ影を落とす
  // 反対側との和から引くので、手前へ一様に傾いた平面には影が出ない
  float above = nearness(p + ivec2(-drop, drop));
  float crease = (above + nearness(p + ivec2(drop, -drop)) - 2. * here) / max(here, 1e-7);
  float shaded = smoothstep(.12, .3, crease) * step(here, above);
  color *= mix(vec3(1.), vec3(.66, .66, .82), shaded);
  // 手前の紙の縁は、かすれた濃い線で締める
  float rim = smoothstep(.25, .6, -bend);

  if (!light) {
    // 1 画素が覆う長さは模様の座標で 1 / scale なので、読む mip の段は分岐の外の値で決まる
    vec4 paint = textureLod(paintMap, at / 420., log2(max(${SIZE}. / 420. / scale, 1.)));
    vec4 fine = textureLod(paintMap, at / 300. + .61, log2(max(${SIZE}. / 300. / scale, 1.)));
    float dab = mix(paint.r, paint.g, smoothstep(.45, .55, wide.a * .4 + wide.b * .6));
    color *= 1. + (dab - .5) * .17 + (fine.a - .5) * .1;
    // 絵の具が乗り切らず、紙の目が明るく残る
    float bare = smoothstep(.62, .78, fine.a) * (1. - smoothstep(.3, .55, dab));
    color = mix(color, color * 1.3 + .015, bare * .5);
    rim *= smoothstep(.3, .55, fine.a);
  }
  color = mix(color, color * vec3(.32, .28, .36), rim * .85);

  outColor = vec4(color * source.a, source.a);
}`;

/** 絵本の画面全体の加工。light の間は、紙の目、筆の跡、輪郭の揺れを省く */
export function createGouache(quality: () => { readonly light: boolean } = () => ({ light: false })) {
  const paint = new THREE.DataTexture(paintPixels(SIZE, 7), SIZE, SIZE);
  paint.wrapS = paint.wrapT = THREE.RepeatWrapping;
  paint.magFilter = THREE.LinearFilter;
  paint.minFilter = THREE.LinearMipmapLinearFilter;
  paint.generateMipmaps = true;
  paint.needsUpdate = true;

  const uniforms = {
    colorMap: { value: null as THREE.Texture | null },
    depthMap: { value: null as THREE.Texture | null },
    paintMap: { value: paint },
    depthParams: { value: new THREE.Vector4() },
    shift: { value: new THREE.Vector2() },
    light: { value: false },
  };
  const scene = new THREE.Scene().add(
    fullScreenTriangle(
      shader({
        uniforms,
        vertexShader: FULL_SCREEN_VERTEX,
        fragmentShader,
        depthTest: false,
        depthWrite: false,
      }),
    ),
  );
  const screen = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const output = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  const forward = new THREE.Vector3();
  const shift = createPaintShift();

  const composite = (renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, source: THREE.WebGLRenderTarget) => {
    output.setSize(source.width, source.height);
    // シェーダーを差し替えるとコンパイルで止まるので、uniform で分ける
    uniforms.light.value = quality().light;
    uniforms.colorMap.value = source.texture;
    uniforms.depthMap.value = source.depthTexture;
    const p = camera.projectionMatrix.elements;
    uniforms.depthParams.value.set(p[10]!, p[14]!, Math.log2(camera.far + 1), 0);
    const { x, y } = shift(camera.getWorldDirection(forward), 360 * p[5]!);
    uniforms.shift.value.set(x, y);
    renderer.setRenderTarget(output);
    renderer.render(scene, screen);
    return output.texture;
  };
  /** 使わない間の描画先を手放す。次に描くと作り直される */
  return Object.assign(composite, { release: () => output.dispose() });
}
