import { SPECIES, type SpeciesId } from './species';

// 模様の座標は体長に対する比。q.x は前が正、s = .5 - q.x は吻端を 0 とする位置

export type Rgb = [number, number, number];

export interface Palette {
  back: Rgb;
  belly: Rgb;
  mid: Rgb;
  scar: Rgb;
}

/** painted は sRGB、realistic は線形の値 */
export const PALETTES: Record<SpeciesId, { painted: Palette; realistic: Palette }> = {
  blue: {
    painted: { back: [0.33, 0.49, 0.64], belly: [0.82, 0.88, 0.9], mid: [0.58, 0.73, 0.82], scar: [0.74, 0.84, 0.89] },
    realistic: { back: [0.045, 0.085, 0.115], belly: [0.33, 0.38, 0.4], mid: [0.16, 0.24, 0.28], scar: [0.28, 0.35, 0.38] },
  },
  humpback: {
    painted: { back: [0.2, 0.33, 0.5], belly: [0.95, 0.95, 0.92], mid: [0.5, 0.64, 0.76], scar: [0.76, 0.82, 0.84] },
    realistic: { back: [0.017, 0.022, 0.029], belly: [0.52, 0.53, 0.52], mid: [0.12, 0.13, 0.13], scar: [0.24, 0.25, 0.24] },
  },
  sperm: {
    painted: { back: [0.42, 0.39, 0.44], belly: [0.91, 0.89, 0.86], mid: [0.54, 0.51, 0.55], scar: [0.8, 0.77, 0.76] },
    realistic: { back: [0.052, 0.043, 0.042], belly: [0.45, 0.43, 0.4], mid: [0.1, 0.085, 0.08], scar: [0.27, 0.25, 0.23] },
  },
  orca: {
    painted: { back: [0.11, 0.14, 0.21], belly: [0.97, 0.97, 0.94], mid: [0.55, 0.62, 0.7], scar: [0.35, 0.4, 0.48] },
    realistic: { back: [0.007, 0.008, 0.01], belly: [0.66, 0.67, 0.64], mid: [0.13, 0.15, 0.17], scar: [0.06, 0.065, 0.07] },
  },
  narwhal: {
    painted: { back: [0.24, 0.27, 0.34], belly: [0.93, 0.93, 0.9], mid: [0.56, 0.57, 0.6], scar: [0.97, 0.9, 0.74] },
    realistic: { back: [0.035, 0.036, 0.04], belly: [0.56, 0.56, 0.53], mid: [0.17, 0.16, 0.155], scar: [0.62, 0.52, 0.32] },
  },
};

const vec2 = ([a, b]: readonly number[]) => `vec2(${a.toFixed(4)}, ${b.toFixed(4)})`;

const BODIES: Record<SpeciesId, string> = {
  blue: /* glsl */ `
  // 腹はやや淡く、胸びれの下面と縁は白っぽい
  k.mid = (1. - smoothstep(-.055, -.025, q.y + (n1 - .5) * .03)) * .55;
  float blotch = latticeNoise(q * vec3(34., 52., 52.) + seed) * .66 + latticeNoise(q * vec3(85., 110., 110.) + seed) * .34;
  float amount = .7 - .12 * tr.y;
#if STYLE == 3
  float fleck = mix(latticeNoise(q * vec3(150., 190., 190.) + seed * 1.3), .5, faded(px, 190.));
  float mottle = smoothstep(amount - .24, amount + .12, blotch * .7 + fleck * .3);
  // 遠くでは、近くで見たときの平均の濃さ (個体差で変わる) へ寄せる
  float patches = mix(mottle, .15 + .29 * tr.y, faded(px, 85.));
  k.scar = patches * smoothstep(.1, .3, s) * (1. - smoothstep(.85, .97, s)) * smoothstep(-.06, .01, q.y) * (.4 + .4 * tr.y);
  float cloudy = latticeNoise(q * vec3(14., 22., 22.) + seed * 2.1);
  k.mid = max(k.mid, smoothstep(.3, .75, cloudy) * .6 * smoothstep(.1, .3, s));
#else
  float patches = mix(smoothstep(amount - .02, amount + .02, blotch), (1. - amount) * .5, faded(px, 70.));
  k.scar = patches * smoothstep(.25, .42, s) * (1. - smoothstep(.85, .95, s)) * smoothstep(-.05, -.01, q.y) * (.35 + .5 * tr.y);
  k.mid = max(k.mid, smoothstep(.45, .7, latticeNoise(q * 11. + seed)) * .35 * smoothstep(.22, .4, s));
#endif
  k.light = fin.x * max(under, smoothstep(.55, .9, finEdge));
  k.line += grooves(q, s, .56, -.026, 34., px);`,
  humpback: /* glsl */ `
  float white = tr.z;
  float edge = mix(-.028, -.083, smoothstep(.17, .42, s)) + (white - .5) * .036 + (n1 - .5) * .05;
  k.light = (1. - smoothstep(edge - soft, edge + soft, q.y)) * (1. - smoothstep(.6, .8, s));
  // 胸びれは下面が白く、上面の白さは個体で大きく違う
  float flipperWhite = max(under, smoothstep(-soft * 8., soft * 8., white * 1.3 - .25 - n1 * .7));
  k.light = mix(k.light, flipperWhite, smoothstep(.35, .65, fin.x));
  float blot = latticeNoise(q * vec3(30., 30., 22.) + seed);
  float flukeWhite = under * smoothstep(-soft * 4., soft * 4., white * 1.15 - .2 - blot * .7 - abs(q.z) * 1.1 + .05);
  k.light = mix(k.light, flukeWhite, smoothstep(.35, .65, fin.y));
  float spots = smoothstep(.73, .78, latticeNoise(q * 130. + seed)) * (1. - faded(px, 130.));
  k.mid = spots * (1. - smoothstep(.2, .3, s)) * step(-.02, q.y);
  k.scar = scratches(q, seed, px) * tr.y * .35;
  float pleats = grooves(q, s, .5, -.034, 20., px) * (1. - fin.x);
  k.line += pleats;
#if STYLE == 3
  k.bump -= pleats * .001;
  // ノイズの格子が体の軸にそろうと四角く見えるので、斜めに回して引く
  vec3 tilted = mat3(.36, .8, -.48, -.8, .52, .3, .48, .3, .82) * q;
  k.mid = max(k.mid, smoothstep(.45, .8, latticeNoise(tilted * 34. + seed * 1.9)) * .12 * (1. - faded(px, 26.) * .5) * (1. - k.light));
  // フジツボは、こぶの並ぶ頭と下顎、胸びれと尾びれの先に群れで付く。ザトウの胸びれの finEdge は先端でも .74 ほど
  float roots = max(max((1. - smoothstep(.14, .24, s)) * (1. - fin.x), fin.x * smoothstep(.45, .72, finEdge)),
    fin.y * smoothstep(.09, .13, abs(q.z)));
  if (roots > 0. && faded(px, 210.) < 1.) {
    float cluster = smoothstep(.5, .66, noise3(q * 42. + seed * 2.7));
    float barnacle = roots * cluster * smoothstep(.58, .78, noise3(tilted * 210. + seed)) * (1. - faded(px, 210.));
    k.scar = max(k.scar, barnacle * .8);
    k.bump += barnacle * .0012;
  }
#endif`,
  sperm: /* glsl */ `
  float lips = 1. - smoothstep(.004, .012 + .012 * tr.z, mouthDistance + (n1 - .5) * .012);
  k.light = lips * (1. - smoothstep(.27, .31, s));
  float patchArea = length(vec2((s - .62) / .13, (q.y + .083) / .022)) + (latticeNoise(q * 40. + seed) - .5) * .9;
  k.light = max(k.light, (1. - smoothstep(1. - soft * 6., 1. + soft * 6., patchArea + .5 - tr.z)));
  // 頭の後ろのしわ
#if STYLE == 3
  float area = smoothstep(.3, .42, s) * (1. - smoothstep(.78, .88, s)) * (1. - fin.x);
  float near = 1. - faded(px, 95.);
  // .32 は筋の濃さの平均で、遠くでは筋の代わりにこの濃さで塗る
  float crease = .32;
  if (area > 0. && near > 0.) {
    // 値のノイズの格子が模様に出ないように、筋を横切る向きの座標を揺らす
    float bend = (noise3(q * 23. + 3.) - .5) * .055;
    float ripple = noise3(vec3(q.x * 16., (q.y + bend) * 100., q.z * 95.) + seed);
    // 幅を画素の大きさに合わせて広げ、そのぶん薄くする
    float width = .14 + px * 60.;
    float thin = (1. - smoothstep(0., width, abs(ripple - .5))) * .14 / width;
    thin *= smoothstep(.15, .55, noise3(q * 19. + seed)) * 1.7;
    crease = mix(crease, thin, near);
    k.bump = -thin * near * area * .0002 * .14 / width;
  }
  k.line += crease * area * .85;
  // 線は描く側で凹みにも使われる。画素の細さの筋では四角い照り返しになるので打ち消し、凹みは上の浅いものだけにする
  k.bump += crease * area * .85 * .0012;
  k.mid = smoothstep(.35, .75, latticeNoise(q * vec3(12., 24., 24.) + seed)) * .45 * (1. - k.light);
#else
  float wrinkled = smoothstep(.3, .42, s) * (1. - smoothstep(.78, .88, s)) * (1. - fin.x) * (1. - faded(px, 95.));
  float ripple = noise3(vec3(q.x * 34., (q.y + .012 * noise3(q * 30.)) * 190., q.z * 170.) + seed);
  float crease = 1. - smoothstep(.02, .13, abs(ripple - .5));
  k.mid = crease * wrinkled * .7;
  k.bump = -crease * wrinkled * .0009;
#endif
  k.mid = max(k.mid, smoothstep(.1, .3, s) * (1. - smoothstep(.1, .3, s - .1)) * .25);
  float head = 1. - smoothstep(.24, .4, s);
#if STYLE == 3
  if (head > 0.) k.scar = max(scratches(q, seed, px), scratches(q.xzy * vec3(1., 1., -1.), seed + 9., px)) * head * (.16 + .49 * tr.y);
#else
  k.scar = max(scratches(q, seed, px), scratches(q.xzy * vec3(1., 1., -1.), seed + 9., px)) * head * (.25 + .75 * tr.y);
#endif`,
  orca: /* glsl */ `
  // 下顎から腹の白。胸びれより後ろは細くなる
  float chin = s < .14 ? mouthY - .003 : mix(-.036, -.082, smoothstep(.14, .3, s));
  chin = mix(chin, -.098, smoothstep(.36, .46, s));
  k.light = (1. - smoothstep(chin - soft, chin + soft, q.y)) * (1. - smoothstep(.6, .66, s));
  // 背びれの後ろの脇へ、後ろ上がりに伸びる白
  vec2 lobe = vec2(s - .66, q.y + .05 - (s - .66) * .42);
  float flank = length(lobe / vec2(.105, .028 + .006 * (tr.z - .5)));
  float stem = length(vec2((s - .59) / .09, (q.y + .082) / .036));
  k.light = max(k.light, 1. - smoothstep(1. - soft * 20., 1. + soft * 20., min(flank, stem)));
  k.light *= 1. - max(fin.x, fin.z);
  k.light = mix(k.light, under * (1. - smoothstep(.06, .09, abs(q.z))), smoothstep(.35, .65, fin.y));
  // 目の斜め後ろ上の白い楕円
  vec2 patchAt = vec2(s - .14, q.y - .018 - (s - .14) * (.25 + .2 * (tr.y - .5)));
  float patchShape = length(patchAt / vec2(.038 + .008 * (tr.z - .5), .0135 + .004 * (tr.y - .5)));
  k.light = max(k.light, (1. - smoothstep(1. - soft * 30., 1. + soft * 30., patchShape)) * step(.02, abs(q.z)));
  // 背びれの後ろの鞍形
  vec2 saddleAt = vec2((s - .53 - (q.y - .07) * .55) / (.052 + .015 * tr.y), (q.y - .095) / (.052 + .012 * tr.z));
#if STYLE == 3
  float saddle = length(saddleAt) + (latticeNoise(q * 16. + seed) - .5) * (.2 + tr.y * .5);
#else
  float saddle = length(saddleAt) + (latticeNoise(q * 28. + seed) - .5) * (.3 + tr.y * .7);
#endif
  k.mid = (1. - smoothstep(.8, 1.1, saddle)) * (1. - fin.z) * (.45 + .55 * max(tr.w, 0.));
  k.scar = scratches(q, seed, px) * tr.y * .25;`,
  narwhal: /* glsl */ `
  // 若いと一様な灰色、年を取ると背と脇に黒いまだら、老いるとほぼ白
  float age = max(tr.w, 0.);
  float young = 1. - smoothstep(.18, .42, age);
  float up = smoothstep(-.07, .1, q.y);
  float head = 1. - smoothstep(.05, .22, s);
  float cover = clamp((.1 + up * up * 1.15 + head * .6 * up + head * .2) * (1.5 - 1.05 * age), 0., 1.);
  float blot = latticeNoise(q * vec3(120., 150., 150.) + seed) * .6 + latticeNoise(q * vec3(40., 52., 52.) + seed) * .4;
  float level = .2 + cover * .55;
#if STYLE == 3
  // 境目のぼけた斑に細かい点を混ぜる。遠くでは早めに平均の濃さへ寄せて、粗い粒を出さない
  float fleck = mix(latticeNoise(q * vec3(300., 340., 340.) + seed * 1.6), .5, faded(px, 340.));
  float spotted = mix((1. - smoothstep(level - .1, level + .07, blot * .8 + fleck * .2)) * .9,
    smoothstep(.2, .9, cover) * .9, faded(px, 90.));
#else
  // 斑の縁は画素の大きさに合わせてぼかす。幅を固定すると、遠くで白黒の粒になる
  float blur = max(.03, px * 30.);
  float spotted = mix(1. - smoothstep(level - blur, level + blur, blot), smoothstep(.2, .9, cover), faded(px, 140.));
#endif
  float dark = max(spotted, smoothstep(.6, 1.05, cover + (n1 - .5) * .5) * .92);
#if STYLE == 3
  // finEdge (付け根から先への割合) は頂点の間を補間した値なので、狭い幅で塗ると境目が三角形に沿ってでこぼこになる
  float rim = max(max(fin.x, fin.y), fin.z) * smoothstep(.1, 1.1, finEdge);
  dark = max(dark, rim * .85);
#else
  float rim = max(max(fin.x, fin.y), fin.z) * smoothstep(.3, .8, finEdge);
  dark = max(dark, rim * .9);
#endif
  k.light = 1. - dark;
  k.mid = young * (1. - .35 * (1. - up));`,
};

/** 口の線。頂点の変形と模様の両方が使う */
export function mouthGlsl(species: SpeciesId): string {
  const features = SPECIES[species].features;
  return `
const vec2 MOUTH[5] = vec2[5](${features.mouth.map(vec2).join(', ')});
vec2 mouthAt(float s, float y) {
  float d = 1., at = MOUTH[0].y;
  for (int i = 0; i < 4; i++) {
    vec2 a = MOUTH[i], b = MOUTH[i + 1], p = vec2(s, y) - a, e = b - a;
    d = min(d, length(p - e * clamp(dot(p, e) / dot(e, e), 0., 1.)));
    if (s > a.x) at = mix(a.y, b.y, clamp((s - a.x) / e.x, 0., 1.));
  }
  return vec2(d, at);
}
`;
}

/** 種ごとの模様。skin() が返す量に、画風の側が色と陰影を付ける */
export function skinGlsl(species: SpeciesId): string {
  const { features } = SPECIES[species];
  return /* glsl */ `
struct Skin { float light; float mid; float scar; float line; float bump; };

const vec2 EYE = ${vec2(features.eye)};
${mouthGlsl(species)}

/** 細かい模様は 1 周期が数ピクセルを切る前に消す */
float faded(float px, float frequency) { return smoothstep(.35, 1.1, px * frequency); }

float scratches(vec3 q, float seed, float px) {
#if STYLE == 3
  if (faded(px, 70.) >= 1.) return 0.;
  // 筋を横切る向きの座標を揺らすと、等高線が長さも向きもまちまちな曲がった傷になる
  float bend = (latticeNoise(q * 15. + seed) - .5) * .05;
  float curve = latticeNoise(vec3((q.x + q.y * .55) * 9., (q.y - q.x * .55 + bend) * 110., q.z * 30.) + seed);
  float width = max(.012, px * 40.);
  float some = smoothstep(.55, .75, latticeNoise(q * 19. + seed * 1.7));
  return (1. - smoothstep(width * .3, width, abs(curve - .5))) * min(.024 / width, 1.) * some * (1. - faded(px, 70.));
#else
  float n = latticeNoise(vec3((q.x + q.y * .55) * 11., (q.y - q.x * .55) * 260., q.z * 26.) + seed);
  float gaps = smoothstep(.45, .7, latticeNoise(q * 24. + seed * 1.7));
  return (1. - smoothstep(.012, .035, abs(n - .5))) * gaps * (1. - faded(px, 160.));
#endif
}

float grooves(vec3 q, float s, float end, float top, float count, float px) {
  float area = (1. - smoothstep(top - .012, top + .004, q.y)) * smoothstep(.02, .07, s) * (1. - smoothstep(end - .1, end, s));
  if (area <= 0.) return 0.;
  float a = atan(q.z, -q.y - .01) * count;
  return area * .34 * smoothstep(.62, 1., abs(cos(a))) * (1. - faded(px, count * 3.));
}


Skin skin(vec3 q, vec3 objectNormal, vec4 fin, float finEdge, vec4 tr, float px, float soft) {
  Skin k = Skin(0., 0., 0., 0., 0.);
  float s = .5 - q.x;
  float seed = tr.x * 37.;
  float n1 = latticeNoise(q * vec3(13., 20., 20.) + seed) * .7 + latticeNoise(q * vec3(37., 55., 55.) + seed) * .3;
  float under = 1. - smoothstep(-.12, .12, objectNormal.y);
  vec2 mouth = mouthAt(s, q.y);
  float mouthDistance = mouth.x, mouthY = mouth.y;
  ${BODIES[species]}
  float lineWidth = max(.0011, px * .6);
  k.line += .6 * (1. - smoothstep(lineWidth * .4, lineWidth * 1.6, mouthDistance))
    * (1. - step(MOUTH[4].x, s)) * (1. - fin.x) * (1. - fin.y);
  return k;
}
`;
}
