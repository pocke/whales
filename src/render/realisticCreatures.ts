import * as THREE from 'three';

/** 写実の画風の小魚と渡り鳥の形。どちらも +x が前 */

export const REALISTIC_FISH = 450;

type Point = [number, number, number];

/** 面ごとの頂点と法線を足していく */
function createShape() {
  const positions: number[] = [];
  const parts: number[] = [];
  const index: number[] = [];
  /** part: x は部位、y はその中の座標 */
  const vertex = (p: Point, part: [number, number]) => {
    positions.push(...p);
    parts.push(...part);
    return positions.length / 3 - 1;
  };
  return {
    vertex,
    triangle: (a: number, b: number, c: number) => index.push(a, b, c),
    /** 行どうしを帯でつなぐ */
    strip(rows: number[][]) {
      for (let i = 0; i + 1 < rows.length; i++) {
        for (let j = 0; j + 1 < rows[i].length; j++) {
          const [a, b, c, d] = [rows[i][j], rows[i][j + 1], rows[i + 1][j], rows[i + 1][j + 1]];
          index.push(a, c, b, b, c, d);
        }
      }
    },
    fan(points: Point[], part: (p: Point, i: number) => [number, number]) {
      const at = points.map((p, i) => vertex(p, part(p, i)));
      for (let i = 1; i + 1 < at.length; i++) index.push(at[0], at[i], at[i + 1]);
    },
    geometry() {
      const geometry = new THREE.InstancedBufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.setAttribute('part', new THREE.Float32BufferAttribute(parts, 2));
      geometry.setIndex(index);
      geometry.computeVertexNormals();
      return geometry;
    },
  };
}

/** 楕円の断面を前から後ろへ並べた胴。stations は [x, 上下の半径, 左右の半径, 中心の高さ] */
function loft(shape: ReturnType<typeof createShape>, stations: number[][], sides: number, part: number) {
  shape.strip(
    stations.map(([x, height, width, lift = 0]) =>
      Array.from({ length: sides + 1 }, (_, j) => {
        const a = (j / sides) * Math.PI * 2;
        // 背は +1、腹は -1
        return shape.vertex([x, lift + Math.cos(a) * height, Math.sin(a) * width], [part, Math.cos(a)]);
      }),
    ),
  );
}

export const FISH_PART = { body: 0, fin: 1, tail: 2 };

/** 体長 1。イワシのような紡錘形で、尾びれは二股 */
export function realisticFishGeometry() {
  const shape = createShape();
  loft(
    shape,
    [
      [0.5, 0, 0],
      [0.43, 0.05, 0.028],
      [0.3, 0.095, 0.052],
      [0.12, 0.118, 0.062],
      [-0.08, 0.1, 0.05],
      [-0.24, 0.062, 0.028],
      [-0.35, 0.028, 0.012],
      [-0.4, 0.03, 0.008],
    ],
    8,
    FISH_PART.body,
  );
  for (const side of [-1, 1]) {
    shape.fan(
      [
        [-0.39, 0, 0],
        [-0.4, side * 0.03, 0],
        [-0.58, side * 0.15, 0],
        [-0.47, side * 0.02, 0],
      ],
      (_, i) => [FISH_PART.tail, i === 2 ? 1 : 0],
    );
    shape.fan(
      [
        [0.24, -0.04, side * 0.052],
        [0.09, -0.06, side * 0.13],
        [0.13, -0.075, side * 0.06],
      ],
      (_, i) => [FISH_PART.fin, i === 1 ? 1 : 0],
    );
  }
  shape.fan(
    [
      [0.1, 0.11, 0],
      [-0.02, 0.19, 0],
      [-0.08, 0.16, 0],
      [-0.1, 0.09, 0],
    ],
    (_, i) => [FISH_PART.fin, i === 1 || i === 2 ? 1 : 0],
  );
  shape.fan(
    [
      [-0.12, -0.085, 0],
      [-0.26, -0.052, 0],
      [-0.24, -0.11, 0],
    ],
    (_, i) => [FISH_PART.fin, i === 2 ? 1 : 0],
  );
  return shape.geometry();
}

export const BIRD_PART = { body: 0, wing: 1, under: 2, beak: 3 };

/** 翼の付け根から先まで。[左右の位置, 前縁の x, 後縁の x, 厚み] */
const WING = [
  [0.14, 0.34, -0.3, 0.09],
  [0.55, 0.4, -0.3, 0.085],
  [1.05, 0.36, -0.26, 0.06],
  [1.6, 0.14, -0.3, 0.035],
  [2.05, -0.14, -0.42, 0.015],
  [2.4, -0.52, -0.58, 0],
];
/** 翼の断面。[前縁からの位置, 厚みの割合] */
const SECTION = [
  [0, 0.15],
  [0.3, 1],
  [0.65, 0.55],
  [1, 0],
];
const WING_ROOT = WING[0][0];
const WING_TIP = WING[WING.length - 1][0];

/**
 * 翼開長 4.8 のカモメに似た鳥。part.y は翼では付け根から先まで 0〜1、胴では背が 1 で腹が -1。
 * 翼の前縁から後縁までは chord の属性で 0〜1
 */
export function realisticBirdGeometry() {
  const shape = createShape();
  /** 翼でない頂点の chord は 0 */
  const chords: number[] = [];
  loft(
    shape,
    [
      [0.86, 0.085, 0.075, 0.07],
      [0.72, 0.15, 0.13, 0.06],
      [0.56, 0.13, 0.12, 0.03],
      [0.25, 0.23, 0.21],
      [-0.15, 0.21, 0.19],
      [-0.52, 0.12, 0.11, 0.01],
      [-0.72, 0.05, 0.07, 0.02],
    ],
    8,
    BIRD_PART.body,
  );
  loft(
    shape,
    [
      [1.1, 0.012, 0.01, 0.05],
      [0.86, 0.05, 0.045, 0.065],
    ],
    6,
    BIRD_PART.beak,
  );
  shape.fan(
    [
      [-0.62, 0.02, 0],
      [-1.08, 0.02, 0.24],
      [-1.14, 0.02, 0],
      [-1.08, 0.02, -0.24],
    ],
    () => [BIRD_PART.body, 1],
  );
  for (const side of [-1, 1]) {
    for (const top of [1, -1]) {
      const rows = WING.map(([z, lead, trail, thick]) => {
        const span = (z - WING_ROOT) / (WING_TIP - WING_ROOT);
        return SECTION.map(([chord, share]) => {
          const bulge = thick * share;
          const at = shape.vertex(
            [lead + (trail - lead) * chord, 0.05 + bulge * (top === 1 ? 1 : -0.35), side * z],
            [top === 1 ? BIRD_PART.wing : BIRD_PART.under, span],
          );
          chords[at] = chord;
          return at;
        });
      });
      // 面の表が外を向く順に並べる
      shape.strip(side * top === 1 ? rows : [...rows].reverse());
    }
  }
  const geometry = shape.geometry();
  const count = geometry.getAttribute('position').count;
  geometry.setAttribute('chord', new THREE.Float32BufferAttribute(Array.from({ length: count }, (_, i) => chords[i] ?? 0), 1));
  return geometry;
}

/** 写実の魚と鳥の塗り。part と normal を受け取る */
export const REALISTIC_FRAGMENT = /* glsl */ `
in vec2 vPart;
in vec3 vNormal;
in float vChord;

/** 鏡のような体に映る色。上は空、下は暗い海 */
vec3 surroundings(vec3 r) {
  vec3 sky = skyColor(normalize(vec3(r.x, max(r.y, .03), r.z)));
  return mix(sky, waterDeep * waterLight(), smoothstep(.12, -.3, r.y));
}

vec3 fishColor(vec3 n, vec3 toEye, vec3 tint) {
  float side = vPart.y;
  vec3 bounce = reflect(-toEye, n);
  // 脇腹の鱗は少し上を向いていて、見下ろしても空を映す
  vec3 mirrored = surroundings(normalize(bounce + vec3(0., .35, 0.)));
  vec3 light = sunColor * max(dot(n, sunDir), 0.) + ambientColor;
  float shine = pow(max(dot(bounce, sunDir), 0.), 12.);
  if (vPart.x > .5) {
    // ひれは向こう側の色が透ける
    vec3 behind = surroundings(-toEye);
    return mix(behind, tint * light * 1.4, .4 + .25 * (1. - vPart.y));
  }
  vec3 back = tint * light * .9 + mirrored * tint * 1.6;
  vec3 silver = mirrored * vec3(.86, .9, .92) + vec3(.1, .12, .13) * light;
  float flank = smoothstep(.62, .2, side);
  vec3 color = mix(back, silver, flank);
  // 背と腹の境の暗い筋
  color *= 1. - .3 * smoothstep(.16, 0., abs(side - .5));
  return color + sunColor * shine * (.25 + .9 * flank) * (.5 + 2.5 * vGlint) + mirrored * vGlint * flank * .5;
}

vec3 birdColor(vec3 n) {
  vec3 white = vec3(.8, .8, .78), mantle = vec3(.3, .34, .4), black = vec3(.035, .037, .045);
  vec3 base;
  if (vPart.x > 2.5) base = vec3(.75, .48, .08);
  else if (vPart.x > .5) {
    float span = vPart.y, chord = vChord;
    bool under = vPart.x > 1.5;
    base = under ? white * .95 : mantle * (1.05 - .25 * chord * step(.45, chord));
    // 初列風切は黒く、後ろの縁は白い
    float tip = smoothstep(.6, .74, span + .08 * chord);
    base = mix(base, black, tip * (under ? .75 : 1.));
    base = mix(base, white, smoothstep(.82, .9, chord) * (1. - smoothstep(.62, .72, span)));
    // 風切羽の 1 枚ずつの筋
    float feather = fract(span * 17. + chord * 2.2);
    base *= 1. - .3 * smoothstep(.55, .8, chord) * smoothstep(.22, 0., abs(feather - .5));
  } else base = mix(white, mantle, smoothstep(.45, .8, vPart.y));
  float wrap = max(dot(n, sunDir) * .75 + .25, 0.);
  return base * (sunColor * wrap + ambientColor * (.8 + .2 * n.y));
}
`;
