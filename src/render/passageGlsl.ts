import { BURST_START, GIRTH, GIRTH_PROFILE, HEAD_SHARE } from '../sim/passage';
import type { Splash } from '../sim/waterFx';

const n = (value: number) => value.toFixed(3);

/** シェーダーに渡す、体の通り抜け方。x は秒数で、尾から通るときは負。w より後には水を飛ばさない */
export const passOf = ({ span, dx, dz, headFirst, stop }: Splash): [number, number, number, number] => [headFirst ? span : -span, dx, dz, stop];

/** pass は passOf の値。u は先に通る端から後の端までの 0〜1 */
export const PASS_PARS = /* glsl */ `
float girthAt(float a) {
  float g = ${n(GIRTH_PROFILE[0][1])};
${GIRTH_PROFILE.slice(1)
  .map(([to, high], i) => `  g = mix(g, ${n(high)}, clamp((a - ${n(GIRTH_PROFILE[i]![0])}) / ${n(to - GIRTH_PROFILE[i]![0])}, 0., 1.));`)
  .join('\n')}
  return g;
}
float passGirth(vec4 pass, float u) { return girthAt(pass.x >= 0. ? u : 1. - u); }
/** 通り道の中ほどからのずれ */
vec2 passAt(vec4 pass, float u) { return pass.yz * (u - .5); }
/** 通り抜けに時間のかかる体ほど 1 に近い。一度に通る体は、場所で大きさを変えない */
float passLong(vec4 pass) { return clamp(abs(pass.x) / .4, 0., 1.); }
float burstGrowth(float age, vec4 pass) { return mix(${n(BURST_START)}, 1., smoothstep(0., 1., age / max(abs(pass.x) * ${n(HEAD_SHARE)}, .01))); }
const float GIRTH_RATIO = ${n(GIRTH)};
`;
