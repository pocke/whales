// 水彩の画面全体の加工。半分の解像度で塗り面にまとめ、元の解像度で色溜まりと紙を重ねる
import * as THREE from 'three';
import { paperRepeat, PAPER_TILE } from '../sim/paper';
import { rainAt } from '../sim/weather';
import type { World } from '../sim/world';
import { ANCHORED, ANCHOR_WRAP, createAnchor } from './anchored';
import { BAKE_WAIT, cloudBaker } from './cloudBaker';
import { FULL_SCREEN_VERTEX, fullScreenTriangle, shader } from './material';
import { noiseTexture } from './noiseTexture';
import type { WhaleInstance } from './whale';

/** 塗り面を作る解像度の、画面に対する比 */
const RESOLUTION = 0.5;
const PAPER_SIZE = 512;
const RETRY_DELAY = 30_000;
let paper: { texture: THREE.DataTexture; ready: Promise<void> } | null = null;

/** 画風の切り替えのたびに作り直さないように、1 枚を使い回す。中身が届くまでは平らな紙 */
function paperTexture() {
  if (paper) return paper;
  const data = new Uint8Array(PAPER_SIZE * PAPER_SIZE * 2).fill(128);
  const texture = new THREE.DataTexture(data, PAPER_SIZE, PAPER_SIZE, THREE.RGFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  // 浅い角度で見る海面や地面で、紙の目がぼけて消えない
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  const ready = new Promise<void>((resolve) => {
    const request = () =>
      cloudBaker.bake(
        { kind: 'paper', size: PAPER_SIZE },
        ([baked]) => {
          texture.image.data = baked!;
          texture.needsUpdate = true;
          resolve();
        },
        () => setTimeout(request, RETRY_DELAY),
      );
    request();
  });
  return (paper = { texture, ready });
}

const COMMON = /* glsl */ `
precision highp float;
${ANCHORED}
uniform sampler2D source;
/** x: 画面の幅 / 高さ, y: 画面の高さの画素数の逆数 */
uniform vec2 shape;
in vec2 vUv;

vec3 toDisplay(vec3 c) { return pow(clamp(c, 0., 1.), vec3(1. / 2.2)); }
float luma(vec3 c) { return dot(c, vec3(.3, .6, .1)); }

/** 明るさを数段にまとめて、顔料の色味を寄せる */
vec3 flatWash(vec3 c, Surface s, float ripple, float near) {
  // 塗り面の境目と色味は、塗り面より大きなうねりで決める
  vec4 hue = anchoredNoise(s, 1.);
  float value = max(luma(c), .001);
  const float STEP = .17;
  float t = value / STEP + (hue.b - .5) * 1.1 * (1. - near * .7) + ripple * .25 - .5;
  // 段の境目は、ところによって溶けたり、くっきり残ったりする
  float soft = mix(.14, .5, smoothstep(.35, .65, hue.a));
  float banded = (floor(t) + smoothstep(.5 - soft, .5 + soft, fract(t)) + .5) * STEP;
  c *= mix(1., clamp(banded / value, .6, 1.5), .9);
  c *= 1. + ((hue.r - .5) * vec3(.2, -.05, -.06) + (hue.g - .5) * vec3(.06, -.12, .12)) * (1. - near);
  return mix(vec3(luma(c)), c, 1.18);
}
`;

/** 周りの色を集めて細部を捨て、明るさを数段の塗り面にまとめる。出力の a は視線の向きの距離の log2 */
const washShader = /* glsl */ `
${COMMON}
out vec4 outColor;

void main() {
  float z = viewZ(vUv);
  Surface s = surfaceAt(vUv, z);
  vec4 n = anchoredNoise(s, .25);
  // 塗り面の外周を、紙の上で水が広がったように揺らす
  float near = 1. - smoothstep(60., 130., z);
  vec2 aspect = vec2(1. / shape.x, 1.) * min(shape.x, 1.);
  vec2 center = vUv + (n.rg - .5) * aspect * mix(.013, .003, near);
  float cz = viewZ(center);
  // 濡れた紙に置いた所 (遠景と、ところどころの染み) は広く混ざる
  float wet = smoothstep(200., 3000., cz) * .4 + smoothstep(.45, .75, n.a) * .9 * (1. - near);
  float radius = mix(.004, .013, clamp(wet, 0., 1.));
  vec4 sum = vec4(0.);
  float total = 0.;
  for (int i = 0; i < 12; i++) {
    float r = sqrt((float(i) + .5) / 12.) * radius;
    float a = float(i) * 2.39996;
    vec2 uv = center + vec2(cos(a), sin(a)) * r * aspect;
    float sz = viewZ(uv);
    // 手前の物と奥は混ぜない。遠景どうしは、山と空も滲んで混ざる
    float w = max(1. - smoothstep(.15, .4, abs(sz - cz) / min(sz, cz)), smoothstep(1500., 4000., min(sz, cz)));
    vec4 texel = textureLod(source, uv, 0.);
    // 星のような 1 点の明るさは塗り面に混ぜない。混ぜると、周りに暗い縁ができる
    w /= 1. + 4. * luma(texel.rgb);
    sum += texel * w;
    // 加算で描く流れ星は alpha が 1 を超える
    total += min(texel.a, 1.) * w;
  }
  vec3 c = total > .001 ? toDisplay(sum.rgb / total) : toDisplay(textureLod(source, vUv, 0.).rgb);

  outColor = vec4(flatWash(c, s, n.b - .5, near), log2(max(z, 1.)));
}`;

const paintShader = /* glsl */ `
${COMMON}
uniform sampler2D washMap;
/** 塗り面のぼかしと色溜まりを省き、段と紙だけで描く */
uniform bool light;
uniform sampler2D paperMap;
uniform vec2 paperScale;
/** 雨の跡の濃さ */
uniform float rain;
out vec4 outColor;

const vec3 PAPER = vec3(.97, .95, .9);

float hash(uvec3 c, uint salt) {
  uint n = (c.x * 1597334677u) ^ (c.y * 3812015801u) ^ (c.z * 2798796415u) ^ (salt * 1979697957u);
  n = (n ^ (n >> 15)) * 2246822519u;
  n ^= n >> 13;
  return float(n >> 8) / 16777215.;
}

/** 空間の升目ごとの球が表面を切った所を、水滴が落ちて顔料を外へ押しやった跡 (バックラン) にする。x: 縁, y: 内側 */
vec2 droplets(Surface s, float size, float wobble) {
  vec3 q = (s.shift + s.p) / size;
  // 海面は高さ 0 にある。升目の境目がそこに来ると、どの球も海面を切らず跡が出ない
  q.y += .24;
  // 折り返しの前後で、同じ升目が同じ値を引く
  uvec3 cell = uvec3(ivec3(floor(q)) & (int(${ANCHOR_WRAP}. / size + .5) - 1));
  if (hash(cell, 1u) > .85) return vec2(0.);
  vec3 c = fract(q) - .5 - (vec3(hash(cell, 2u), hash(cell, 3u), hash(cell, 4u)) - .5) * .2;
  float r = (length(c) + wobble * .16) / (.22 + .18 * hash(cell, 5u));
  float rim = smoothstep(.72, .95, r) * (1. - smoothstep(.95, 1.08, r));
  return vec2(rim, 1. - smoothstep(.6, 1., r));
}

/** 画面での跡の大きさが距離によらないように、距離に合わせた 2 段の升目を混ぜる */
vec2 backrun(Surface s, float wobble) {
  float level = min(log2(max(s.dist, 8.) * screenSpan(min(shape.x, 1.) / 6.)), 14.);
  float size = exp2(floor(level));
  // 2 段を半々に重ねると跡が薄くなるので、入れ替わりは段の中ほどの短い間にする
  return mix(droplets(s, size, wobble), droplets(s, size * 2., wobble), smoothstep(.35, .65, fract(level)));
}

void main() {
  vec4 src = texture(source, vUv);
  float z = viewZ(vUv);
  float near = 1. - smoothstep(60., 130., z);
  Surface s = surfaceAt(vUv, z);
  vec4 fine = anchoredNoise(s, .0625);
  vec2 aspect = vec2(1. / shape.x, 1.) * min(shape.x, 1.);
  // 紙の目は表面に貼る。画面に固定すると、泳いだり見回したりする間、汚れたガラス越しに見える
  vec2 tooth = anchoredTexture(paperMap, s, ${PAPER_TILE} * min(shape.x, 1.)).rg;
  // 輪郭が紙の目に沿って少し震える
  vec2 wobble = ((fine.rg - .5) * .006 * (1. - near * .8) + (tooth - .5) * .0022) * aspect;
  vec2 uv = vUv + wobble;

  float coverage = min(src.a, 1.);
  vec3 raw = toDisplay(src.rgb / max(coverage, .001));
  float range = log2(max(z, 1.));
  float reserve = 0., pool = 0.;
  vec3 color;
  if (light) {
    color = flatWash(raw, s, fine.b - .5, near);
  } else {
    vec4 wash = textureLod(washMap, uv, 0.);
    // 色溜まりの線の太さは、ところによって変わる
    float r = mix(mix(.0022, .0065, smoothstep(.3, .7, fine.a)), .0043, near);
    vec4 left = textureLod(washMap, uv - vec2(r, 0.) * aspect, 0.), right = textureLod(washMap, uv + vec2(r, 0.) * aspect, 0.);
    vec4 down = textureLod(washMap, uv - vec2(0., r) * aspect, 0.), up = textureLod(washMap, uv + vec2(0., r) * aspect, 0.);
    vec4 behind = vec4(left.a, right.a, down.a, up.a) - range;
    // 両側が奥にある細い物 (遠くの群れや胸びれ) は、縁を付けると黒い線になる
    float thin = smoothstep(.2, .8, max(min(behind.x, behind.y), min(behind.z, behind.w)));
    // 周りより手前にある物は、ぼかした塗り面ではなく形のとおりに塗る
    float standing = smoothstep(.4, 1., max(max(behind.x, behind.y), max(behind.z, behind.w)));
    color = wash.rgb;
    float shown = max(near * .85, standing * .85);
    if (shown > 0.) {
      vec4 crisp = textureLod(source, vUv + wobble * .3, 0.);
      color = mix(color, toDisplay(crisp.rgb / clamp(crisp.a, .001, 1.)), shown);
    }

    // 周りのどこよりも明るい所は、マスキングで紙を残したように抜く。片側だけと比べると、物の縁が白く抜ける
    float around = max(max(luma(left.rgb), luma(right.rgb)), max(luma(down.rgb), luma(up.rgb)));
    reserve = smoothstep(.09, .24, luma(raw) - max(around, luma(color)));
    color = mix(color, mix(raw, PAPER, .45), reserve);

    // 顔料は塗り面の内側の暗い方に溜まる
    float darker = (luma(left.rgb) + luma(right.rgb) + luma(down.rgb) + luma(up.rgb)) * .25 - luma(wash.rgb);
    float outline = dot(smoothstep(.1, .9, behind), vec4(.25)) * 2. * (1. - smoothstep(11., 14., range));
    pool = max(smoothstep(.005, .09, darker), outline) * (1. - reserve) * (1. - thin) * mix(.3 + 1.2 * smoothstep(.3, .7, fine.b), .9, near);
  }

  float blue = clamp((color.b - color.r) * 2.5, 0., 1.);
  float density = 1. + pool * .55;
  // 顔料の粒は紙の谷に沈む。青い顔料ほど粒立つ
  density += (.5 - tooth.r) * (.11 + .28 * blue) + (.5 - tooth.g) * .14;
  density += (fine.a - .45) * .5 * (1. - near);
  // 手前は絵の具がたっぷり、遠くは水で薄める
  density += .3 * near - .3 * smoothstep(10., 14.5, range) * (1. - smoothstep(14.8, 15.2, range));
  if (rain > 0.) {
    vec2 mark = backrun(s, tooth.r - .5);
    density += (mark.x * .4 - mark.y * .35) * rain;
  }
  color = max(color - (color - color * color) * (density - 1.), 0.);

  color *= 1. + (tooth.r - .5) * .035;
  // 紙の山は絵の具が乗らずに白く残る。明るい所ほど残りやすい
  float dry = smoothstep(.86, .98, tooth.r) * smoothstep(.6, .9, luma(color));
  color = mix(color, PAPER, dry * .3);
  color *= PAPER;

  // 画面の端は塗り残して、不揃いな縁にする
  vec2 pixel = vUv * vec2(shape.x, 1.) / min(shape.x, 1.);
  vec2 whole = vec2(shape.x, 1.) / min(shape.x, 1.);
  float edge = min(min(pixel.x, whole.x - pixel.x), min(pixel.y, whole.y - pixel.y));
  float aa = shape.y * 1.5;
  // 塗り残した縁だけは絵の縁なので、画面の紙を読む
  vec2 sheet = vUv * paperScale;
  // 分岐の中では暗黙の微分が定まらないので、外で求める
  vec2 gx = dFdx(sheet), gy = dFdy(sheet);
  // 紙の値がどうであっても、これより内側の画素は縁の処理で色が変わらない。
  // .027 は inset が edge から引く最大の量 (.002 + .022 + .006 / 2)
  if (edge < .027 + max(.012, aa)) {
    float margin = textureGrad(paperMap, sheet, gx, gy).r;
    float ragged = textureGrad(paperMap, sheet * .11, gx * .11, gy * .11).r * .6
      + textureGrad(paperMap, sheet * .04 + .37, gx * .04, gy * .04).r * .4;
    float inset = edge - .002 - ragged * .022 - (margin - .5) * .006;
    float painted = smoothstep(-aa, aa, inset);
    color = mix(color, color - (color - color * color) * .7, (1. - smoothstep(0., .012, inset)) * painted);
    color = mix(PAPER * (1. + (margin - .5) * .09), color, painted);
  }

  // 裂け目の合成が alpha を被覆率として割るので、色にも掛けて返す
  outColor = vec4(pow(color, vec3(2.2)) * coverage, coverage);
}`;

/** 水彩の View に差し込む合成。quality は泳いでいる途中でも変わるので毎フレーム読む */
export function createWatercolor(quality: () => { readonly light: boolean } = () => ({ light: false })) {
  const createTarget = () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  const wash = createTarget();
  const output = createTarget();
  const anchor = createAnchor();
  const shared = {
    ...anchor.uniforms,
    source: { value: null as THREE.Texture | null },
    noiseMap: { value: noiseTexture() },
    shape: { value: new THREE.Vector2(1, 1) },
  };
  const paint = {
    washMap: { value: wash.texture },
    paperMap: { value: paperTexture().texture },
    paperScale: { value: new THREE.Vector2() },
    rain: { value: 0 },
    light: { value: false },
  };
  const pass = (uniforms: Record<string, THREE.IUniform>, fragmentShader: string) => {
    const material = shader({ uniforms, vertexShader: FULL_SCREEN_VERTEX, fragmentShader, depthTest: false, depthWrite: false });
    return new THREE.Scene().add(fullScreenTriangle(material));
  };
  const washing = pass(shared, washShader);
  const painting = pass({ ...shared, ...paint }, paintShader);
  const screen = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  let world: World | null = null;

  return {
    passes: () => [
      { object: washing, target: wash },
      { object: painting, target: output },
    ],
    /** 次に描くときに確保し直される */
    release() {
      wash.dispose();
      output.dispose();
    },
    update(state: World, list: readonly WhaleInstance[], own: WhaleInstance) {
      world = state;
      anchor.follow(state.origin, list, own);
    },
    /** 切り替えの用意が延びないように、アニメーションフレームは待たない。最初の描画は裂け目の用意が通す */
    async warmUp(renderer: THREE.WebGLRenderer) {
      // 途中で品質が上がってもコンパイルで止まらないように、軽い版でも塗り面のパスまで用意する
      const compiling = ([[washing, wash], [painting, output]] as const).map(([scene, target]) => {
        renderer.setRenderTarget(target);
        return renderer.compileAsync(scene, screen);
      });
      renderer.setRenderTarget(null);
      // 紙が届かなくても切り替えは進める
      const late = new Promise((resolve) => setTimeout(resolve, BAKE_WAIT));
      await Promise.all([...compiling, Promise.race([paperTexture().ready, late])]);
    },
    composite(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, source: THREE.WebGLRenderTarget) {
      const { width, height } = source;
      output.setSize(width, height);
      anchor.setView(camera, source);
      shared.source.value = source.texture;
      shared.shape.value.set(width / height, 1 / height);
      const repeat = paperRepeat(width, height);
      paint.paperScale.value.set(repeat.x, repeat.y);
      if (world) {
        paint.rain.value = rainAt(world.weather.rain, camera.position.y);
      }
      const { light } = quality();
      paint.light.value = light;
      if (light) {
        // 内蔵 GPU はメモリを CPU と分け合うので、使わない描画先は手放す。次に描くときに確保し直される
        wash.dispose();
      } else {
        wash.setSize(Math.max(1, Math.round(width * RESOLUTION)), Math.max(1, Math.round(height * RESOLUTION)));
        renderer.setRenderTarget(wash);
        renderer.render(washing, screen);
      }
      renderer.setRenderTarget(output);
      renderer.render(painting, screen);
      return output.texture;
    },
  };
}
