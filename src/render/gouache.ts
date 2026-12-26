import * as THREE from 'three';
import { WAVES } from '../sim/terrainWaves';
import { createRandom } from '../sim/math';
import type { World } from '../sim/world';
import { ANCHORED, createAnchor } from './anchored';
import { FULL_SCREEN_VERTEX, fullScreenTriangle, shader } from './material';
import { noiseTexture } from './noiseTexture';
import { SEE_THROUGH_HEIGHT, SEE_THROUGH_LEVEL } from './seeThrough';
import type { WhaleInstance } from './whale';

const SIZE = 256;
/** 海面の高さが収まる幅 (m)。遠い海面は粗い格子で補間するので、その場の波の式とは合わないが、振幅の和は超えない */
// 水面より下の体を描く面 (seeThrough.ts) と同じ高さにすると、float の丸めで体の画素がまだらに海面とみなされ、影が砂粒状に崩れる
export const WATER_BAND = WAVES.reduce((sum, { amplitude }) => sum + amplitude, 0.03);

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

const NEARNESS = /* glsl */ `
/** 視線の奥行きの逆数。平らな面では画面上で直線になるので、2 階差分が面の切れ目だけを拾う */
float nearness(ivec2 p) {
  // 画面の外を読むと 0 が返り、画面の端が面の切れ目に見える
  float d = texelFetch(depthMap, clamp(p, ivec2(0), textureSize(depthMap, 0) - 1), 0).r;
#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
  return 1. / max(exp2(d * depthParams.z) - 1., 1.);
#else
  return (d + depthParams.x) / depthParams.y;
#endif
}`;

/** 輪郭を揺らすノイズを読む。下地と仕上げで共通 */
const FRAY = /* glsl */ `
/** 輪郭を揺らす量。screen は画面の高さの画素数 */
vec2 frayNoise(Surface s, float screen) {
  float level = log2(max(s.dist, 8.) * screenSpan(.2));
  float period = exp2(floor(level)), blend = smoothstep(.3, .7, fract(level));
  // 手前の面を選び直す所では画面上の微分が飛ぶので、ミップは 1 周期の画素数から決める
  float lod = max(log2(64. * max(s.dist, 8.) / (period * .5 * lens.y * screen)), 0.);
  vec2 noise = vec2(0.);
  if (blend < 1.) noise += (1. - blend) * textureLod(noiseMap, (mod(s.shift, period) + s.p) / period, lod).rg;
  if (blend > 0.) noise += blend * textureLod(noiseMap, (mod(s.shift, period * 2.) + s.p) / (period * 2.), lod - 1.).rg;
  return noise;
}

vec2 frayAt(Surface s, vec2 uv, vec2 size) {
  // 輪郭の内と外で揺れが食い違うと縁がちぎれるので、近くの一番手前の面の距離で読む
  ivec2 q = ivec2(uv * size);
  int reach = int(3. * size.y / 720. + .5);
  float front = max(nearness(q), max(
    max(nearness(q + ivec2(reach, 0)), nearness(q - ivec2(reach, 0))),
    max(nearness(q + ivec2(0, reach)), nearness(q - ivec2(0, reach)))));
  // 水平線の近くの平らな面は隣の画素との距離の差が大きいので、少しずつ手前の面に寄せる
  float lifted = smoothstep(1.02, 1.1, front / max(nearness(q), 1e-7));
  vec2 noise = frayNoise(s, size.y);
  if (lifted > 0.) noise = mix(noise, frayNoise(surfaceAt(uv, 1. / front), size.y), lifted);
  return noise;
}`;

/**
 * 画面の上でゆっくり変わる量は、縦横半分の大きさで先に求めておく。
 * 3D ノイズと表面の模様を元の大きさで画素ごとに読むと、内蔵 GPU では仕上げ全体の 4 割ほどを占める
 */
const fieldShader = /* glsl */ `
precision highp float;
${ANCHORED}
uniform sampler2D colorMap, paintMap;
uniform bool light;
in vec2 vUv;
out vec4 outColor;

${NEARNESS}

${FRAY}

void main() {
  vec2 size = vec2(textureSize(colorMap, 0));
  // この画素の中心は元の画素の境目に当たるので、深度と視線がそろうように元の画素 1 つの中心で読む
  vec2 at = (vec2(min(ivec2(gl_FragCoord.xy) * 2, ivec2(size) - 1)) + .5) / size;
  Surface surface = surfaceAt(at, viewZ(at));
  // 半分の大きさでは微分が 2 倍になる。模様のミップは仕上げる画素の大きさで選ぶ
  Surface halved = surface;
  halved.dx *= .5;
  halved.dy *= .5;
  halved.turnX *= .5;
  halved.turnY *= .5;
  vec4 wide = anchoredTexture(paintMap, halved, 1100. / 720.);
  vec2 noise = light ? vec2(.5) : frayAt(surface, at, size);
  outColor = vec4(noise, wide.ba);
}`;

const fragmentShader = /* glsl */ `
precision highp float;
${ANCHORED}
uniform sampler2D colorMap, paintMap, fieldMap;
uniform bool light;
uniform float waterLevel, waveReach;
in vec2 vUv;
out vec4 outColor;

${NEARNESS}

${FRAY}

vec3 rayThrough(ivec2 p, vec2 size) {
  return mat3(cameraMatrix) * vec3(((vec2(p) + .5) / size * 2. - 1. + lens.zw) / lens.xy, -1.);
}

float heightAt(ivec2 p, vec2 size) {
  return cameraMatrix[3].y + rayThrough(p, size).y / max(nearness(p), 1e-7);
}

/** この画素の視線が近クリップ面 (renderer.ts の 2 m) を抜ける高さ */
float nearPlaneHeight(ivec2 p, vec2 size) {
  return cameraMatrix[3].y + rayThrough(p, size).y * 2.;
}

/**
 * 近クリップ面がこの画素で水面を切る見込み (0〜1)。水面の切れ目は波の高さにできる。
 * 1 と 0 の 2 値にすると、カメラが境をまたぐコマで水平線の縁が一度に消える
 */
float nearWater(ivec2 p, vec2 size) {
  return 1. - smoothstep(${WATER_BAND.toFixed(2)}, ${(WATER_BAND + 0.35).toFixed(2)}, nearPlaneHeight(p, size));
}

bool inWaterBand(ivec2 p, vec2 size) { return abs(heightAt(p, size)) < ${WATER_BAND.toFixed(2)}; }

${SEE_THROUGH_HEIGHT}

/** 水面より下の体の画素は、実際の位置ではなく透かしの面の深度を持つ */
bool seenThrough(ivec2 p, vec2 size) {
  float level = seeThroughLevel(waveReach, cameraMatrix[3].y, waterLevel);
  // カメラが面より下のときは、体の深度がこの高さに書かれない。カメラが低いと面が近クリップ面 (2 m) より手前になり、
  // 深度は 2 m に丸まる
  return cameraMatrix[3].y > level
    && (nearness(p) > .4995 || abs(heightAt(p, size) - level) < .005 + 2e-4 / max(nearness(p), 1e-7));
}

void main() {
  vec2 size = vec2(textureSize(colorMap, 0));
  // 模様と縁の太さは、画面の高さ 720 画素を基準にする
  float scale = size.y / 720.;
  // xy: 輪郭を揺らすノイズ, z: 色むら, w: 紙の目
  // 下地の画素 i は、元の画素 2i の中心で求めた値を持つ
  vec4 field = texture(fieldMap, (gl_FragCoord.xy * .5 + .25) / vec2(textureSize(fieldMap, 0)));

  // 色紙を手で切ったように、輪郭をわずかに揺らす
  vec2 fray = vec2(0.);
  Surface surface;
  if (!light) {
    // 模様は描いた物の表面に貼る。画面に固定すると、見回すたびに輪郭が波打つ
    surface = surfaceAt(vUv, viewZ(vUv));
    vec2 noise = field.rg;
    // 水平線の近くは 1 行ごとに距離が大きく変わる。下地の値では揺れが数画素の塊にまとまり、
    // 波打って見えるので、そこは画素ごとに読む
    float own = smoothstep(.02, .04, length(surface.dy) / surface.dist);
    if (own > 0.) noise = mix(noise, frayAt(surface, vUv, size), own);
    fray = (noise - .5) * 1.7;
  }
  vec2 uv = vUv + fray * 5. * scale / size;
  vec4 source = texture(colorMap, uv);
  float alpha = max(source.a, 1e-3);
  vec3 color = source.rgb / alpha;

  // 色数を減らす。明るさを段にして、境目は色むらで揺らす
  float luma = sqrt(max(dot(color, vec3(.3, .6, .1)), 1e-5));
  float tone = luma * 9. + (field.z - .5) * .5;
  // 段の境目は 1 画素ぶんぼかして、点滅させない
  float soft = clamp(fwidth(tone), 1e-4, .5);
  float level = (floor(tone) + smoothstep(.5 - soft, .5 + soft, fract(tone))) / 9.;
  float stepped = mix(luma, max(level, .03), .55);
  color *= (stepped * stepped) / (luma * luma);
  color *= vec3(1.04, 1., .93) * (1. + (field.z - .5) * vec3(.2, .02, -.2));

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
  // 手前の紙の縁は、かすれた濃い線で締める
  float rim = smoothstep(.25, .6, -bend);
  // 海面は紙ではない。海面の裏と海底が水平線で合わさる所、波が波に重なる所、画面を横切る水面の切れ目を
  // 段差とみなすと、横一線の影と縁になる。カメラが高いと水面は画面を横切らないので、そのまま紙として描く
  bool wet = nearPlaneHeight(p, size) < waterLevel;
  // 影は右下の紙との差からも出るので、水を通して見える海面が右下にある所にも付けない
  ivec2 front = p + ivec2(-drop, drop), back = p + ivec2(drop, -drop);
  // カメラが低いと透かしの面が海面の高さの幅に入るので、水面の下の体が落とす影まで消えてしまう
  if (shaded > 0. && cameraMatrix[3].y < 3. && !seenThrough(front, size)
    && (inWaterBand(front, size) || (nearWater(back, size) >= 1. && inWaterBand(back, size)))) shaded = 0.;
  // 水の上から見た水平線の縁は残す。水を通して見た海面と、水中の物に接する海面の縁を消す
  if (rim > 0. && inWaterBand(p, size)) {
    float below = -${WATER_BAND.toFixed(2)};
    bool touching = heightAt(p + ivec2(near, 0), size) < below || heightAt(p - ivec2(near, 0), size) < below
      || heightAt(p + ivec2(0, near), size) < below || heightAt(p - ivec2(0, near), size) < below;
    rim *= touching ? 0. : 1. - nearWater(p, size);
  }
  // 水に溶けて見えない距離には、影も縁も付けない
  if (wet) {
    shaded *= 1. - smoothstep(100., 200., 1. / above);
    rim *= 1. - smoothstep(100., 200., 1. / here);
  }

  color *= mix(vec3(1.), vec3(.66, .66, .82), shaded);

  if (!light) {
    vec4 paint = anchoredTexture(paintMap, surface, 360. / 720.);
    float dab = mix(paint.r, paint.g, smoothstep(.45, .55, field.w * .4 + field.z * .6));
    color *= 1. + (dab - .5) * .17 + (paint.a - .5) * .1;
    // 絵の具が乗り切らず、紙の目が明るく残る
    float bare = smoothstep(.62, .78, paint.a) * (1. - smoothstep(.3, .55, dab));
    color = mix(color, color * 1.3 + .015, bare * .5);
    rim *= smoothstep(.3, .55, paint.a);
  }
  color = mix(color, color * vec3(.32, .28, .36), rim * .85);

  outColor = vec4(color * source.a, source.a);
}`;

/** 絵本の画面全体の加工。light の間は、紙の目、筆の跡、輪郭の揺れを省く */
export function createGouache(
  quality: () => { readonly light: boolean } = () => ({ light: false }),
  waterLevel: THREE.IUniform<number> = { value: 0 },
  waveReach: THREE.IUniform<number> = { value: SEE_THROUGH_LEVEL },
) {
  const paint = new THREE.DataTexture(paintPixels(SIZE, 7), SIZE, SIZE);
  paint.wrapS = paint.wrapT = THREE.RepeatWrapping;
  paint.magFilter = THREE.LinearFilter;
  paint.minFilter = THREE.LinearMipmapLinearFilter;
  paint.generateMipmaps = true;
  paint.anisotropy = 4;
  paint.needsUpdate = true;

  // 絵本のクジラは頭が大きい
  const anchor = createAnchor(true);

  const createTarget = () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  const field = createTarget();
  const output = createTarget();

  const uniforms = {
    ...anchor.uniforms,
    colorMap: { value: null as THREE.Texture | null },
    noiseMap: { value: noiseTexture() },
    paintMap: { value: paint },
    light: { value: false },
    fieldMap: { value: field.texture },
    waterLevel,
    waveReach,
  };
  const pass = (source: string) => {
    const material = shader({ uniforms, vertexShader: FULL_SCREEN_VERTEX, fragmentShader: source, depthTest: false, depthWrite: false });
    return new THREE.Scene().add(fullScreenTriangle(material));
  };
  const fieldPass = pass(fieldShader);
  const painting = pass(fragmentShader);
  const screen = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const composite = (renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, source: THREE.WebGLRenderTarget) => {
    output.setSize(source.width, source.height);
    // シェーダーを差し替えるとコンパイルで止まるので、uniform で分ける
    uniforms.light.value = quality().light;
    uniforms.colorMap.value = source.texture;
    anchor.setView(camera, source);
    field.setSize(Math.ceil(source.width / 2), Math.ceil(source.height / 2));
    renderer.setRenderTarget(field);
    renderer.render(fieldPass, screen);
    renderer.setRenderTarget(output);
    renderer.render(painting, screen);
    return output.texture;
  };
  return Object.assign(composite, {
    passes: () => [
      { object: fieldPass, target: field },
      { object: painting, target: output },
    ],
    update({ origin }: World, list: readonly WhaleInstance[], own: WhaleInstance) {
      anchor.follow(origin, list, own);
    },
    /** 使わない間の描画先を手放す。次に描くと作り直される */
    release() {
      field.dispose();
      output.dispose();
    },
  });
}
