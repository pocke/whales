import * as THREE from 'three';
import { currentSwell, PATTERN_PERIOD, SWELLS, wavePhase } from '../sim/terrainWaves';
import { WAVE_TILE, WIND, waveSpectrum } from '../sim/waveSpectrum';
import { fullScreenTriangle, FULL_SCREEN_VERTEX, shader } from './material';

/** light のときは、波の本数と解像度と読む回数を減らす。うねりの高さは CPU と揃えたまま変えない */
export type SeaQuality = () => { readonly light: boolean };

/** 添字は seaDetail。0 が軽い段 */
const TIERS = [
  { size: 128, waves: 20 },
  { size: 256, waves: 32 },
] as const;
const MAX_WAVES = TIERS[1].waves;
/** うねりが平らになる距離。これより近いチャンクは格子を細かくする */
export const SWELL_REACH = 240;
/** 泡が消えるまでの時定数 (秒) */
const FOAM_SECONDS = 3;

const bakeShader = /* glsl */ `
uniform vec4 waves[${MAX_WAVES}];
uniform int waveCount;
uniform sampler2D before;
uniform float foamKeep, breaking;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 slope = vec2(0.);
  float squeeze = 0.;
  for (int i = 0; i < waveCount; i++) {
    vec4 wave = waves[i];
    float phase = dot(wave.xy, vUv) * 6.283185307 - wave.w;
    slope += wave.z * normalize(wave.xy) * cos(phase);
    squeeze += wave.z * sin(phase);
  }
  // 波の山が寄り集まった所が崩れて泡になり、少しの間残る
  float foam = max(smoothstep(breaking, breaking + .08, squeeze), textureLod(before, vUv, 0.).a * foamKeep);
  outColor = vec4(slope, dot(slope, slope), foam);
}`;

/** 細かい波の傾きと泡を、毎フレーム 1 枚のタイルに焼く */
function createWaveBake() {
  const targets = TIERS.map(({ size }) =>
    [0, 1].map(() => {
      const target = new THREE.WebGLRenderTarget(size, size, {
        type: THREE.HalfFloatType,
        depthBuffer: false,
        generateMipmaps: true,
        minFilter: THREE.LinearMipmapLinearFilter,
        wrapS: THREE.RepeatWrapping,
        wrapT: THREE.RepeatWrapping,
      });
      target.texture.anisotropy = 4;
      return target;
    }),
  );
  const uniforms = {
    waves: { value: Array.from({ length: MAX_WAVES }, () => new THREE.Vector4()) },
    waveCount: { value: 0 },
    before: { value: null as THREE.Texture | null },
    foamKeep: { value: 0 },
    breaking: { value: 1 },
  };
  const material = shader({ uniforms, vertexShader: FULL_SCREEN_VERTEX, fragmentShader: bakeShader, depthTest: false, depthWrite: false });
  const triangle = fullScreenTriangle(material);
  const camera = new THREE.OrthographicCamera();
  const spectra = TIERS.map(({ waves }) => waveSpectrum(waves));
  let turn = 0;
  let last = 0;
  return {
    warmUpTarget: triangle,
    pass: () => ({ object: triangle, target: targets[0]![0]! }),
    render(renderer: THREE.WebGLRenderer, tier: number, time: number, gain: number) {
      spectra[tier]!.forEach(({ kx, ky, slope, omega, phase }, i) =>
        uniforms.waves.value[i]!.set(kx, ky, slope, (omega * time + phase) % (Math.PI * 2)),
      );
      uniforms.waveCount.value = spectra[tier]!.length;
      // 別の段や画風から戻ったときは、残っている古い泡を捨てる
      const passed = Math.abs(time - last);
      uniforms.foamKeep.value = passed > 1 ? 0 : Math.exp(-passed / FOAM_SECONDS);
      // 荒れるほど、低い山でも崩れる
      uniforms.breaking.value = 0.68 - 0.22 * gain;
      last = time;
      const previous = targets[tier]![turn]!;
      turn = 1 - turn;
      const next = targets[tier]![turn]!;
      uniforms.before.value = previous.texture;
      const current = renderer.getRenderTarget();
      renderer.setRenderTarget(next);
      renderer.render(triangle, camera);
      renderer.setRenderTarget(current);
      return next.texture;
    },
  };
}

export function createRealisticSea(quality: SeaQuality) {
  const bake = createWaveBake();
  const uniforms = {
    waveMap: { value: null as THREE.Texture | null },
    swellPhases: { value: SWELLS.map(() => 0) },
    swellGain: { value: 1 },
    seaDetail: { value: 1 },
  };
  return {
    uniforms,
    warmUpTarget: bake.warmUpTarget,
    pass: bake.pass,
    update(time: number) {
      SWELLS.forEach(({ speed }, i) => (uniforms.swellPhases.value[i] = wavePhase(speed, time)));
      uniforms.swellGain.value = currentSwell();
      uniforms.seaDetail.value = quality().light ? 0 : 1;
    },
    prepare(renderer: THREE.WebGLRenderer, time: number) {
      uniforms.waveMap.value = bake.render(renderer, uniforms.seaDetail.value, time, uniforms.swellGain.value);
    },
  };
}

export type RealisticSea = ReturnType<typeof createRealisticSea>;

const f = (n: number) => n.toFixed(4);

/** うねりの高さと傾き。高さは sim/terrainWaves.ts の waveHeight に足す分と同じ式 */
export const SWELL_GLSL = /* glsl */ `
#if STYLE == 3
uniform float swellPhases[${SWELLS.length}];
uniform float swellGain;
float swellFade(vec3 p) { return 1. - smoothstep(${f(SWELL_REACH / 2)}, ${f(SWELL_REACH)}, distance(p, cameraPosition)); }
/** xy: 傾き, z: 高さ。p は patternOffset を足した座標。footprint より短い波は傾きと高さから外す */
vec3 swell(vec2 p, float footprint) {
  vec3 sum = vec3(0.);
${SWELLS.map(
  ({ kx, kz, amplitude }, i) => `  {
    float phase = fract(dot(p, vec2(${kx}., ${kz}.)) / ${PATTERN_PERIOD}.) * 6.283185307 + swellPhases[${i}];
    float shown = 1. - smoothstep(${f(PATTERN_PERIOD / Math.hypot(kx, kz) / 10)}, ${f(PATTERN_PERIOD / Math.hypot(kx, kz) / 4)}, footprint);
    sum += ${f(amplitude)} * shown * vec3(vec2(${kx}., ${kz}.) * ${(Math.PI * 2) / PATTERN_PERIOD} * cos(phase), sin(phase));
  }`,
).join('\n')}
  return sum * swellGain;
}
#endif
`;

/** 波のタイルを読む行列と割る数。行列が回しながら拡大するので、繰り返しの幅は scale を行列の長さで割った値 */
export const WAVE_READS = {
  near: { turn: [2, 1, -1, 2], scale: 2 * WAVE_TILE },
  fine: { turn: [3, -1, 1, 3], scale: WAVE_TILE },
  broad: { turn: [2, -1, 1, 2], scale: 16 * WAVE_TILE },
} as const;

/** 整数の行列で回して読むので、原点が移っても模様は動かない。scale は繰り返しの幅 (m) */
const read = (name: keyof typeof WAVE_READS, [a, b, c, d] = WAVE_READS[name].turn, scale = WAVE_READS[name].scale) => ({
  uv: `mat2(${a}., ${b}., ${c}., ${d}.) * p / ${scale}.`,
  // 読んだ傾きは、座標を回した分だけ逆に回して戻す
  slope: `${name}.rg * mat2(${a}., ${b}., ${c}., ${d}.) / ${f(Math.hypot(a, b))}`,
  variance: `max(${name}.b - dot(${name}.rg, ${name}.rg), 0.)`,
});

const NEAR = read('near');
const FINE = read('fine');
const BROAD = read('broad');

export const REALISTIC_SEA_PARS = /* glsl */ `
#if STYLE == 3
uniform sampler2D waveMap;
uniform int seaDetail;

struct Sea {
  /** 細かい波を除いた、大きな波だけの傾き */
  vec2 broad;
  /** 画素より細かくて傾きに出ない波の、傾きの分散 */
  float variance;
  float crest;
};

vec2 realisticSlope(vec2 p, float dist, float footprint, out Sea sea) {
  // 風の当たる所と凪いだ所で、波の立ち方を少し変える
  vec4 gust = textureLod(detailMap, p / 2048., 2.);
  float rough = (.8 + .4 * gust.r) * (.45 + .55 * swellGain);
  // うねりは正弦波なので、遠くまで照らすと規則的な縞と格子になる。離れた所はタイルの不規則な波に任せる
  vec2 long_ = dist < 200. ? swell(p, footprint).xy * .7 * (1. - smoothstep(50., 200., dist)) : vec2(0.);
  // タイルの繰り返しが格子に並んで見えないように、ゆるく曲げて読む
  vec2 bent = p + (gust.ba - .5) * 40.;
  vec4 near = texture(waveMap, ${NEAR.uv.replace('* p /', '* bent /')});
  // 長い波は 2 方向に偏っていて格子に見えるので、大きく曲げて読み、短い波は落とす
  vec4 broad = texture(waveMap, ${BROAD.uv.replace('* p /', '* (p + (gust.ab - .5) * 100.) /')}, 1.5);
  // タイルの繰り返しは遠くで格子に見えるので、細かい順に傾きから外して、粗さとしてだけ残す
  float nearShown = 1. - smoothstep(100., 420., dist);
  float fineShown = 1. - smoothstep(50., 180., dist);
  vec2 slope = ${NEAR.slope} * .75 * rough * nearShown;
  sea.broad = long_ + ${BROAD.slope} * .75 * rough;
  // 傾きから外した分は、粗さの側に移す
  sea.variance = (max(near.b - nearShown * nearShown * dot(near.rg, near.rg), 0.) + ${BROAD.variance}) * .56 * rough * rough;
  sea.crest = near.a;
  if (seaDetail > 0) {
    vec4 fine = texture(waveMap, ${FINE.uv.replace('* p /', '* (p - (gust.ab - .5) * 24.) /')});
    slope += ${FINE.slope} * .55 * rough * fineShown;
    sea.variance += max(fine.b - fineShown * fineShown * dot(fine.rg, fine.rg), 0.) * .3 * rough * rough;
  } else {
    sea.variance += .006 * rough * rough;
  }
  return slope + sea.broad;
}

/** 水の色に、空の映り込みと、波を透ける光と、太陽のきらめきを重ねる */
vec3 realisticSurface(vec3 body, vec3 n, vec3 V, vec2 slope, Sea sea, vec2 p, float footprint, float height, float lit, float unclouded) {
  float spread = sqrt(sea.variance + .0006);
  // 荒れた面は、かすめて見ても映り込みが鏡ほど強くならない
  float facing = max(dot(n, V), spread * .7);
  // 太陽が低いと、水は暗い藍になり、波は地平線に近い金や桃色の空を映す
  float low = 1. - smoothstep(.08, .4, sunDir.y);
  float fresnel = .02 + .08 * low + (.98 - .08 * low) * pow(1. - min(facing, 1.), 5.);
  vec3 R = reflect(-V, n);
  R.y = max(abs(R.y), spread * .5) * mix(1., .4, low);
  body += vec3(.004, .012, .042) * low;
  vec3 color = mix(body, skyColor(normalize(R)), fresnel);

  // 太陽に向かって見る波の手前の面は、薄い山を光が抜けて青緑になる
  float toward = max(dot(normalize(-V.xz + 1e-5), normalize(sunDir.xz + 1e-5)), 0.);
  float thin = smoothstep(-.1, .6, height) * .6 + clamp(dot(n.xz, V.xz) * 4., 0., 1.);
  color += vec3(.004, .085, .065) * sunColor * toward * toward * toward * thin * (1. - fresnel) * lit;

  vec3 H = normalize(V + sunDir);
  vec2 off = -H.xz / max(H.y, .05) - slope;
  float alpha = sea.variance + .0004;
  float share = exp(-dot(off, off) / alpha) / (3.14159265 * alpha);
  float reflected = .02 + .98 * pow(1. - clamp(dot(V, H), 0., 1.), 5.);
  float shine = share * reflected / (4. * max(facing, .08) * H.y * H.y * H.y * H.y);
  // 画素より細かい波が多い所は、道を一面に光らせずに、明滅する粒に散らす
  float scattered = smoothstep(.12, .5, footprint);
  if (scattered > 0.) {
    float cell = exp2(floor(log2(max(footprint * 2., .5))));
    ivec2 id = ivec2(floor(p / cell)) & ivec2(int(${PATTERN_PERIOD}. / cell + .5) - 1);
    float phase = hash2(id);
    float spark = smoothstep(.7, 1., hash2(id + ivec2(int(time * (5. + 4. * phase) + phase * 9.) & 255, 0)));
    // 升目が四角く見えないように、粒は升の中の丸い点にする
    spark *= 1. - smoothstep(.25, .65, length(fract(p / cell) - .5));
    shine *= mix(1., .25 + 8. * spark, scattered);
  }
  shine = shine * 1.2 / (1. + shine * .3);
  return color + sunColor * shine * smoothstep(-.02, .08, sunDir.y) * unclouded;
}

/** 風で崩れた波頭の白い泡と、風下へ伸びる筋 */
vec3 whitecaps(vec3 color, vec2 p, float crest, float footprint, vec3 light) {
  // 白波は風が強まるまで立たない
  float windy = smoothstep(1.05, 1.6, swellGain);
  if (windy <= 0.) return color;
  vec2 drift = p - vec2(${f(WIND.x)}, ${f(WIND.z)}) * time;
  // x が風下の向き。泡は風に引き延ばされた形にする
  vec2 along = mat2(1., -2., 2., 1.) * drift;
  float patchy = textureLod(detailMap, p / 512., 1.).g;
  vec4 torn = textureLod(detailMap, along / vec2(128., 32.), log2(max(footprint * 18., 1.)));
  vec2 ragged = along + (torn.ba - .5) * 24.;
  float lace = textureLod(detailMap, ragged / vec2(64., 16.), log2(max(footprint * 36., 1.))).g;
  float web = textureLod(detailMap, (ragged + torn.rg * 6.) / vec2(32., 8.), log2(max(footprint * 90., 1.))).r;
  // 崩れた所は薄い膜とちぎれた網目になって、塗りつぶした塊にはならない
  float core = smoothstep(.3, 1., crest + (torn.g - .5) * 1.2) * smoothstep(.05, .35, crest);
  float grain = textureLod(detailMap, (drift + torn.ba * 8.) / vec2(8., 8.), log2(max(footprint * 64., 1.))).a;
  // 値が一定の所をたどると等高線に見えるので、塊を細かい粒で崩す
  float thread = smoothstep(.4, .7, web * .6 + grain * .4);
  float foam = core * (.25 + .75 * thread) * (.4 + 1.2 * lace) * smoothstep(.35, .65, patchy);
  float streak = textureLod(detailMap, vec2(along.x / 1024., along.y / 64.), log2(max(footprint * 8., 1.))).r;
  foam += .25 * smoothstep(.62, .85, streak) * smoothstep(.35, .75, lace) * (.4 + .6 * thread);
  return mix(color, vec3(.55, .59, .62) * light, min(foam, .8) * windy);
}
#endif
`;
