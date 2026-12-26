// 水彩の画面全体の加工。半分の解像度で塗り面にまとめ、元の解像度で色溜まりと紙を重ねる
import * as THREE from 'three';
import { paperRepeat } from '../sim/paper';
import { rainAt } from '../sim/weather';
import type { World } from '../sim/world';
import { BAKE_WAIT, cloudBaker } from './cloudBaker';
import { FULL_SCREEN_VERTEX, fullScreenTriangle, shader } from './material';
import { noiseTexture } from './noiseTexture';

/** 塗り面を作る解像度の、画面に対する比 */
const RESOLUTION = 0.5;
const PAPER_SIZE = 512;
const RETRY_DELAY = 30_000;
/** これより奥は空とみなす。地形と海を描く 28km より先 */
const SKY = 30000;
/** 原点の移動で模様が動かないように、世界の座標はこの長さで折り返す。ノイズの周期はこれを割り切る 2 の冪にする */
const WRAP = 32768;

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
precision highp sampler3D;
uniform sampler2D source, depthMap;
uniform sampler3D noiseMap;
/** x, y: 射影行列の拡大率, z, w: 画面の中心のずれ */
uniform vec4 lens;
uniform vec4 depthParams;
uniform mat4 cameraMatrix;
/** 原点の移動で模様が動かないように足す、折り返した原点の位置 */
uniform vec3 originShift;
/** x: 画面の幅 / 高さ, y: 画面の高さの画素数の逆数 */
uniform vec2 shape;
in vec2 vUv;

float viewZ(vec2 uv) {
  float d = textureLod(depthMap, uv, 0.).r;
#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
  return exp2(d * depthParams.z) - 1.;
#else
  return depthParams.y / (d + depthParams.x);
#endif
}

/**
 * 世界に貼り付いたノイズ。画面での模様の大きさが距離によらないように、距離の 2 の冪ごとに周期を選んで混ぜる。
 * 遠景より奥 (空) は向きだけで決める
 */
vec4 anchored(vec2 uv, float z, float scale) {
  vec3 ray = vec3((uv * 2. - 1. + lens.zw) / lens.xy, -1.);
  vec3 world = mat3(cameraMatrix) * ray;
  vec3 p;
  if (z > ${SKY}.) {
    z = 4096.;
    p = normalize(world) * z;
  } else {
    p = cameraMatrix[3].xyz + originShift + world * z;
  }
  float level = log2(max(z, 8.));
  float size = exp2(floor(level)) * scale;
  // ミップ 0 で読むと、海面を浅く見る所や輪郭で折り返しが出て、泳ぐ間ちらつく
  vec3 dx = dFdx(p) / size, dy = dFdy(p) / size;
  return mix(textureGrad(noiseMap, p / size, dx, dy), textureGrad(noiseMap, p / (size * 2.), dx * .5, dy * .5), fract(level));
}

vec3 toDisplay(vec3 c) { return pow(clamp(c, 0., 1.), vec3(1. / 2.2)); }
float luma(vec3 c) { return dot(c, vec3(.3, .6, .1)); }

/** 明るさを数段にまとめて、顔料の色味を寄せる */
vec3 flatWash(vec3 c, vec2 uv, float z, float ripple, float near) {
  // 塗り面の境目と色味は、塗り面より大きなうねりで決める
  vec4 hue = anchored(uv, z, 1.);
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
  vec4 n = anchored(vUv, z, .25);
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
    vec4 s = textureLod(source, uv, 0.);
    // 星のような 1 点の明るさは塗り面に混ぜない。混ぜると、周りに暗い縁ができる
    w /= 1. + 4. * luma(s.rgb);
    sum += s * w;
    // 加算で描く流れ星は alpha が 1 を超える
    total += min(s.a, 1.) * w;
  }
  vec3 c = total > .001 ? toDisplay(sum.rgb / total) : toDisplay(textureLod(source, vUv, 0.).rgb);

  outColor = vec4(flatWash(c, vUv, z, n.b - .5, near), log2(max(z, 1.)));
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

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

/** 画面の升目ごとに、水滴が落ちて顔料を外へ押しやった跡 (バックラン) を置く。x: 縁, y: 内側 */
vec2 backrun(vec2 p, float wobble) {
  vec2 q = p * 6.;
  vec2 cell = floor(q);
  if (hash(cell + 7.) > .3) return vec2(0.);
  vec2 c = fract(q) - .5 - (vec2(hash(cell), hash(cell + 3.)) - .5) * .4;
  float r = (length(c) + wobble * .16) / (.14 + .2 * hash(cell + 11.));
  float rim = smoothstep(.72, .95, r) * (1. - smoothstep(.95, 1.08, r));
  return vec2(rim, 1. - smoothstep(.6, 1., r));
}

void main() {
  vec4 src = texture(source, vUv);
  float z = viewZ(vUv);
  float near = 1. - smoothstep(60., 130., z);
  vec4 fine = anchored(vUv, z, .0625);
  vec2 aspect = vec2(1. / shape.x, 1.) * min(shape.x, 1.);
  vec2 sheet = vUv * paperScale;
  vec2 tooth = texture(paperMap, sheet).rg;
  // 輪郭が紙の目に沿って少し震える
  vec2 wobble = ((fine.rg - .5) * .006 * (1. - near * .8) + (tooth - .5) * .0022) * aspect;
  vec2 uv = vUv + wobble;

  vec4 crisp = textureLod(source, vUv + wobble * .3, 0.);
  float coverage = min(src.a, 1.);
  vec3 sharp = toDisplay(crisp.rgb / clamp(crisp.a, .001, 1.));
  vec3 raw = toDisplay(src.rgb / max(coverage, .001));
  float range = log2(max(z, 1.));
  float reserve = 0., pool = 0.;
  vec3 color;
  if (light) {
    color = flatWash(raw, vUv, z, fine.b - .5, near);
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
    color = mix(wash.rgb, sharp, max(near * .85, standing * .85));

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
    vec2 mark = backrun(vUv * vec2(shape.x, 1.), tooth.r - .5);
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
  float ragged = texture(paperMap, sheet * .11).r * .6 + texture(paperMap, sheet * .04 + .37).r * .4;
  float inset = edge - .002 - ragged * .022 - (tooth.r - .5) * .006;
  float aa = shape.y * 1.5;
  float painted = smoothstep(-aa, aa, inset);
  color = mix(color, color - (color - color * color) * .7, (1. - smoothstep(0., .012, inset)) * painted);
  color = mix(PAPER * (1. + (tooth.r - .5) * .09), color, painted);

  // 裂け目の合成が alpha を被覆率として割るので、色にも掛けて返す
  outColor = vec4(pow(color, vec3(2.2)) * coverage, coverage);
}`;

/** 水彩の View に差し込む合成。quality は泳いでいる途中でも変わるので毎フレーム読む */
export function createWatercolor(quality: () => { readonly light: boolean } = () => ({ light: false })) {
  const createTarget = () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  const wash = createTarget();
  const output = createTarget();
  const shared = {
    source: { value: null as THREE.Texture | null },
    depthMap: { value: null as THREE.Texture | null },
    noiseMap: { value: noiseTexture() },
    lens: { value: new THREE.Vector4() },
    depthParams: { value: new THREE.Vector4() },
    cameraMatrix: { value: new THREE.Matrix4() },
    originShift: { value: new THREE.Vector3() },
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
    /** 次に描くときに確保し直される */
    release() {
      wash.dispose();
      output.dispose();
    },
    update(state: World) {
      world = state;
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
      const p = camera.projectionMatrix.elements;
      shared.source.value = source.texture;
      shared.depthMap.value = source.depthTexture;
      shared.lens.value.set(p[0]!, p[5]!, p[8]!, p[9]!);
      shared.depthParams.value.set(p[10]!, p[14]!, Math.log2(camera.far + 1), 0);
      shared.cameraMatrix.value.copy(camera.matrixWorld);
      shared.shape.value.set(width / height, 1 / height);
      const repeat = paperRepeat(width, height);
      paint.paperScale.value.set(repeat.x, repeat.y);
      if (world) {
        const { origin, weather } = world;
        shared.originShift.value.set(origin.x % WRAP, 0, origin.z % WRAP);
        paint.rain.value = rainAt(weather.rain, camera.position.y);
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
