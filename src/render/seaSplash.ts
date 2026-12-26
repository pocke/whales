import * as THREE from 'three';
import { FOAM_FADE, FOAM_RISE, FOOTPRINT_LIFE, retireOpacity, SPLASH_FOAM_SECONDS, STRETCH, WAKE_FOAM_SECONDS, WAKE_STRETCH } from '../sim/seaReaction';
import type { WaterFx } from '../sim/waterFx';
import { WIND } from '../sim/waveSpectrum';
import { SPRAY_ANISOTROPY, sprayTexture } from './sprayTexture';
import type { StyleId } from './style';

/** 海面が同時に扱う跡の数。waterFx の枠の数以上にする */
export const SEA_SPOTS = 16;

/** createLighting に混ぜる uniform。模様のテクスチャは写実だけが作る */
export const createSeaSplash = (style: StyleId) => ({
  splashAt: { value: Array.from({ length: SEA_SPOTS }, () => new THREE.Vector4()) },
  splashForm: { value: Array.from({ length: SEA_SPOTS }, () => new THREE.Vector4()) },
  splashFade: { value: new Array<number>(SEA_SPOTS).fill(0) },
  splashCount: { value: 0 },
  sprayNoise: { value: style === 'realistic' ? sprayTexture() : null },
});

export function writeSeaSplash(uniforms: ReturnType<typeof createSeaSplash>, fx: WaterFx, origin: { x: number; z: number }) {
  let count = 0;
  for (const [slot, mark] of fx.footprints.entries()) {
    if (mark.start < 0 || count >= SEA_SPOTS) continue;
    uniforms.splashAt.value[count]!.set(mark.x - origin.x, mark.z - origin.z, mark.yaw, fx.time - mark.start);
    uniforms.splashForm.value[count]!.set(mark.radius, mark.strength, mark.wave ? 1 : 0, slot);
    uniforms.splashFade.value[count] = retireOpacity(mark, fx.time);
    count++;
  }
  uniforms.splashCount.value = count;
}

const f = (n: number) => n.toFixed(4);
/** 泡の模様を読むときに、画素の変化を何倍に見なすか。大きいほど粗いミップを読む */
const WARP_BLUR = { swirl: 6, small: 2.5, tiny: 2.8 };
/** 画素より細い粒は波の動きでちらつくので、泡の模様は画素の大きさより粗く読む。航跡の粒だけは WAKE_GRIT で読む */
const FOAM_SOFT = 2.5;
/** size は粒の模様の 1 周 (m)、soft は FOAM_SOFT を掛けた後の画素の変化をさらに何倍に見なすか */
const WAKE_GRIT = { size: 2.6, soft: 0.4 };

/** 高さの式は sim/seaReaction.ts の seaHeight と同じ。泡の模様も足す。海面のシェーダーから呼ぶ */
export const SEA_SPLASH_PARS = /* glsl */ `
#if STYLE == 3
/** xy: 原点からの相対座標, z: 体の向き, w: 経った秒数 */
uniform vec4 splashAt[${SEA_SPOTS}];
/** x: 根元の半径, y: 強さ, z: 波を立てるなら 1, w: 枠の番号 (詰めた配列の添字は跡の出入りでずれる) */
uniform vec4 splashForm[${SEA_SPOTS}];
/** 枠を空けるために消している跡は 1 より小さい */
uniform float splashFade[${SEA_SPOTS}];
uniform int splashCount;
uniform sampler2D sprayNoise;

float splashBump(float x) { return exp(-x * x); }
float splashHeight(float r, float R, float strength, float age) {
  float depth = R * .2 * strength, rise = sqrt(R / 3.);
  float crater = -depth * splashBump(r / (R * .8)) * smoothstep(0., .2, age) * (1. - smoothstep(0., rise, age));
  float mound = depth * .8 * splashBump(r / (R * .45)) * sin(3.14159265 * clamp((age - rise * .6) / (rise * 1.4), 0., 1.));
  float length_ = R * 1.1, front = R + sqrt(9.8 * length_ / 6.2831853) * age;
  float ring = depth * .26 * splashBump((r - front + length_ * .4) / (length_ * .7)) * cos((r - front) / length_ * 6.2831853)
    * sqrt(R / max(r, R)) * smoothstep(0., rise, age) * exp(-age / 9.);
  return (crater + mound + ring) * smoothstep(0., ${f(FOAM_FADE)}, ${f(FOOTPRINT_LIFE)} - age);
}

/** slope は海面の傾き、foam は泡の濃さ (0〜1)、air は水に混じった泡の濃さ。footprint は 1 画素が覆う長さ、dx と dy は xz の画素ごとの変化、swell はうねりの傾き */
void splashSea(vec2 xz, float footprint, vec2 dx, vec2 dy, vec2 swell, out vec2 slope, out float foam, out float air) {
  slope = vec2(0.);
  foam = air = 0.;
  // 模様が読まれる細かさ。異方性で補えるのは縦横の比が決まった所までで、それより斜めだと長い方に合わせてならされる
  float wx = length(dx), wy = length(dy);
  float blur = max(min(wx, wy), max(wx, wy) / ${f(SPRAY_ANISOTROPY)});
  float fine = 1. - smoothstep(.02, .2, blur * ${f(FOAM_SOFT * WARP_BLUR.small)});
  mat2 downwind = mat2(${f(WIND.x)}, ${f(-WIND.z)}, ${f(WIND.z)}, ${f(WIND.x)});
  for (int i = 0; i < splashCount; i++) {
    vec4 at = splashAt[i];
    vec2 seed = splashForm[i].w * vec2(.37, .61);
    float R = splashForm[i].x, strength = splashForm[i].y, age = at.w;
    vec2 d = xz - at.xy;
    vec2 ahead = vec2(cos(at.z), sin(at.z)), side = vec2(-ahead.y, ahead.x);
    bool waves = splashForm[i].z > .5;
    float stretch = waves ? ${f(STRETCH)} : ${f(WAKE_STRETCH)};
    vec2 q = vec2(dot(d, ahead) / stretch, dot(d, side));
    float r = length(q);
    if (r > R * 3. + 5. * age + 8.) continue;
    if (waves) {
      float e = max(.3, footprint);
      float dh = (splashHeight(r + e, R, strength, age) - splashHeight(r, R, strength, age)) / e;
      // 波の輪が定規で描いたようにそろわないように、場所ごとに強さを変える
      float uneven = .25 + 1.5 * textureLod(sprayNoise, d / 23. + seed, 2.).r;
      slope += splashFade[i] * (ahead * q.x / stretch + side * q.y) / max(r, 1e-3) * dh * uneven;
    }
    // 航跡は細い帯のままにする。外へ広げて裂くのは、跳ねた跡だけ
    float reach = R * (waves ? 1.1 + 1.9 * (1. - exp(-age / 6.)) : 1. + 1.1 * (1. - exp(-age / 5.)));
    float amount = (.5 + .5 * strength) * exp(-age / (waves ? ${f(SPLASH_FOAM_SECONDS)} : ${f(WAKE_FOAM_SECONDS)})) * smoothstep(0., ${f(FOAM_RISE)}, age) * smoothstep(0., ${f(FOAM_FADE)}, ${f(FOOTPRINT_LIFE)} - age) * splashFade[i];
    if (amount <= 0. || r > reach * 1.6) continue;
    // 泡は外へ押し流され、時間とともに大きな塊から消えて筋と網目が残る
    // 模様は跡の中心から読む。世界の座標で読むと、原点が移るときに飛ぶ。
    // うねりの傾きでずらすと、泡が起伏に沿って曲がる。細かい波の傾きまで足すと、隣の画素が離れた所を読んでちらつく
    float shrink = R / reach;
    vec2 drift = (d + (waves ? swell * 4. : vec2(0.))) * shrink;
    vec2 gx = dx * shrink * ${f(FOAM_SOFT)}, gy = dy * shrink * ${f(FOAM_SOFT)};
    vec4 big = textureGrad(sprayNoise, drift / (R * 1.9) + seed, gx / (R * 1.9), gy / (R * 1.9));
    // 升目の形が出ないように、大きく歪ませて読む
    // 次の模様の座標を歪ませる読み出しは粗くする。歪みの変化は gx と gy に入らないので、細かく読むと粒がちらつく
    vec4 swirl = textureGrad(sprayNoise, drift.yx / 11. + big.gb * .4 + seed.yx, gx.yx * ${f(WARP_BLUR.swirl)} / 11., gy.yx * ${f(WARP_BLUR.swirl)} / 11.);
    vec4 small_ = textureGrad(sprayNoise, drift / 3.9 + (swirl.gb - .5) * .9, gx * ${f(WARP_BLUR.small)} / 3.9, gy * ${f(WARP_BLUR.small)} / 3.9);
    vec4 tiny = textureGrad(sprayNoise, drift / 1.3 + (small_.gb - .5) * .5, gx * ${f(WARP_BLUR.tiny)} / 1.3, gy * ${f(WARP_BLUR.tiny)} / 1.3);
    // 風の向きに引き延ばした筋
    float streak = .5;
    if (waves) {
      vec2 along = vec2(12., 2.6);
      streak = textureGrad(sprayNoise, downwind * drift / along + big.ba * .2 + seed, downwind * gx / along, downwind * gy / along).r;
    }
    float torn = waves ? smoothstep(.5, 7., age) : 0.;
    // 輪郭は不規則にちぎる。角度で決める出っ張りは、遠くで模様がならされても残る
    float angle = atan(q.y, q.x + 1e-4);
    float lobes = .08 * sin(angle * 3. + seed.x * 23.) + .07 * sin(angle * 5. + seed.y * 17.) + .07 * sin(angle * 7. - seed.y * 31.);
    float ragged = r / reach + (waves ? lobes : 0.) + (big.r - .5) * .7 + (small_.r - .5) * .25 - (streak - .5) * .7 * torn;
    // 打ち切る半径の手前で消し切って、切れ目を出さない
    float bubbly = amount * (1. - smoothstep(waves ? .5 : .45, waves ? 1.25 : 1.05, ragged)) * (1. - smoothstep(1.4, 1.6, r / reach));
    air = max(air, clamp(bubbly * (.2 + 1.1 * big.r), 0., 1.));
    amount *= 1. - smoothstep(waves ? .4 : .45, waves ? 1. : 1.05, ragged);
    // 湧き上がった水が泡を外へ押すので、中ほどから水面が開いていく
    if (waves) amount *= 1. - .8 * torn * (1. - smoothstep(.15, .75, r / reach + (swirl.r - .5) * .8));
    if (amount <= 0.) continue;
    // 粗いミップは平均の 0.5 に寄るので、そのまま網目の式に入れると全面が線になる。遠くは網目の平均の濃さにする
    float web = mix(.45, 1. - smoothstep(0., .24, abs(small_.r - .5)), fine);
    // 飛沫と同じ読み方だと、航跡はなめらかな塊に見える。粒が大きい模様なら、細かく読んでも画素より細くなりにくい
    float grit = waves ? tiny.a : textureGrad(sprayNoise, drift / ${f(WAKE_GRIT.size)}, gx * ${f(WAKE_GRIT.soft)} / ${f(WAKE_GRIT.size)}, gy * ${f(WAKE_GRIT.soft)} / ${f(WAKE_GRIT.size)}).a;
    float fresh = big.r * (waves ? .5 : .42) + swirl.r * (waves ? .22 : .18) + web * .16 + tiny.r * .24 + grit * (waves ? .16 : .34);
    float lace = web * .36 + streak * .46 + big.r * .22 + tiny.r * .18 + tiny.a * .1;
    float pattern = mix(fresh, lace, torn);
    float threshold = (waves ? 1. : 1.08) - amount * .95;
    // 湧いたばかりの泡も、塊と水面の透ける所がまだらになる
    float clumps = smoothstep(.3, .7, waves ? small_.r * .4 + tiny.r * .3 + streak * .3 : small_.r * .6 + tiny.r * .4);
    float floor_ = waves ? .3 : .45;
    float holes = waves ? mix(1., mix(.12, 1., smoothstep(.38, .62, streak * .55 + swirl.r * .45)), smoothstep(.3, 2.5, age)) : 1.;
    foam = max(foam, smoothstep(threshold - .12, threshold + .4, pattern) * (floor_ + (1. - floor_) * clumps) * smoothstep(0., .12, amount) * holes);
  }
}
/** 泡の混じった水は明るい青緑に、表面の泡は白くする。light は海面に当たる光 */
vec3 splashColor(vec3 color, float foam, float air, vec3 light) {
  color = mix(color, vec3(.035, .19, .2) * light, air * .55);
  // 下の水の映り込みを少し残すと、泡の上にも波の起伏が見える
  return mix(color, vec3(.45, .49, .52) * light + color * .3, foam * (.55 + .35 * foam));
}
#endif
`;
