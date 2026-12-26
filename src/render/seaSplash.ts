import * as THREE from 'three';
import { FOAM_FADE, FOAM_RISE, FOOTPRINT_LIFE, retireOpacity, SPLASH_FOAM_SECONDS, STRETCH, WAKE_FOAM_SECONDS, WAKE_STRETCH } from '../sim/seaReaction';
import type { WaterFx } from '../sim/waterFx';
import { sprayTexture } from './sprayTexture';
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

/** slope は海面の傾き、foam は泡の濃さ (0〜1)、air は水に混じった泡の濃さ。footprint は 1 画素が覆う長さ */
void splashSea(vec2 xz, float footprint, out vec2 slope, out float foam, out float air) {
  slope = vec2(0.);
  foam = air = 0.;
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
    float reach = R * (1. + 1.1 * (1. - exp(-age / 5.)));
    float amount = (.5 + .5 * strength) * exp(-age / (waves ? ${f(SPLASH_FOAM_SECONDS)} : ${f(WAKE_FOAM_SECONDS)})) * smoothstep(0., ${f(FOAM_RISE)}, age) * smoothstep(0., ${f(FOAM_FADE)}, ${f(FOOTPRINT_LIFE)} - age) * splashFade[i];
    if (amount <= 0. || r > reach * 1.5) continue;
    // 泡は外へ押し流され、時間とともに大きな塊から消えて筋と網目が残る
    // 模様は跡の中心から読む。世界の座標で読むと、原点が移るときに飛ぶ
    vec2 drift = d * (R / reach);
    // ループの中で飛ばすと微分が定まらないので、ミップの段は画素の大きさから決める
    float lod = log2(max(footprint * 256. / 3.3, 1.));
    vec4 big = textureLod(sprayNoise, drift / (R * 1.9) + seed, max(lod - log2(R * 1.9 / 3.3), 0.));
    // 升目の形が出ないように、大きく歪ませて読む
    vec4 swirl = textureLod(sprayNoise, drift.yx / 11. + big.gb * .4 + seed.yx, max(lod - 1.7, 0.));
    vec4 small_ = textureLod(sprayNoise, drift / 3.9 + (swirl.gb - .5) * .9, lod);
    vec4 tiny = textureLod(sprayNoise, drift / 1.3 + (small_.gb - .5) * .5, lod + 1.5);
    // 輪郭は不規則にちぎる
    float ragged = r / reach + (big.r - .5) * .7 + (small_.r - .5) * .25;
    amount *= 1. - smoothstep(.45, 1.05, ragged);
    float web = 1. - smoothstep(0., .14, abs(small_.r - .5));
    float pattern = big.r * .42 + swirl.r * .18 + web * .16 + tiny.r * .24 + tiny.a * .34;
    float threshold = 1.08 - amount * .95;
    // 湧いたばかりの泡も、塊と水面の透ける所がまだらになる
    float clumps = smoothstep(.3, .7, small_.r * .6 + tiny.r * .4);
    foam = max(foam, smoothstep(threshold - .12, threshold + .4, pattern) * (.45 + .55 * clumps) * smoothstep(0., .12, amount));
    air = max(air, clamp(amount * (.2 + 1.1 * big.r), 0., 1.));
  }
}
/** 泡の混じった水は明るい青緑に、表面の泡は白くする。light は海面に当たる光 */
vec3 splashColor(vec3 color, float foam, float air, vec3 light) {
  color = mix(color, vec3(.035, .19, .2) * light, air * .55);
  return mix(color, vec3(.5, .54, .57) * light, foam * (.45 + .4 * foam));
}
#endif
`;
