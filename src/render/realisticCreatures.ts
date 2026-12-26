import * as THREE from 'three';

/** 写実の画風の小魚と渡り鳥の形。どちらも +x が前 */

type Point = [number, number, number];

/** 部位。塗りはこの番号で分ける */
const PART = { fish: 0, fin: 1, bird: 0, wing: 1, under: 2, beak: 3, eye: 4 };

function createShape() {
  const positions: number[] = [];
  const parts: number[] = [];
  const index: number[] = [];
  const seams: [number, number][] = [];
  /** part は部位、y はその中の座標、z は翼の前縁 (0) から後縁 (1) まで */
  const vertex = (p: Point, part: number, y: number, z = 0) => {
    positions.push(...p);
    parts.push(part, y, z);
    return positions.length / 3 - 1;
  };
  return {
    vertex,
    seam: (a: number, b: number) => seams.push([a, b]),
    /** 行どうしを帯でつなぐ */
    strip(rows: number[][]) {
      for (let i = 0; i + 1 < rows.length; i++) {
        for (let j = 0; j + 1 < rows[i].length; j++) {
          const [a, b, c, d] = [rows[i][j], rows[i][j + 1], rows[i + 1][j], rows[i + 1][j + 1]];
          index.push(a, c, b, b, c, d);
        }
      }
    },
    fan(points: Point[], part: number, y: (i: number) => number) {
      const at = points.map((p, i) => vertex(p, part, y(i)));
      for (let i = 1; i + 1 < at.length; i++) index.push(at[0], at[i], at[i + 1]);
    },
    geometry() {
      const geometry = new THREE.InstancedBufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.setAttribute('part', new THREE.Float32BufferAttribute(parts, 3));
      geometry.setIndex(index);
      geometry.computeVertexNormals();
      // 輪の始まりと終わりは別の頂点なので、法線をそろえないと折り目が出る
      const normal = geometry.getAttribute('normal');
      const sum = new THREE.Vector3();
      const other = new THREE.Vector3();
      for (const [a, b] of seams) {
        sum.fromBufferAttribute(normal, a).add(other.fromBufferAttribute(normal, b)).normalize();
        normal.setXYZ(a, sum.x, sum.y, sum.z);
        normal.setXYZ(b, sum.x, sum.y, sum.z);
      }
      return geometry;
    },
  };
}

/** 楕円の断面を前から後ろへ並べた胴。stations は [x, 上下の半径, 左右の半径, 中心の高さ] */
function loft(shape: ReturnType<typeof createShape>, stations: number[][], sides: number, part: number) {
  const rows = stations.map(([x, height, width, lift = 0]) =>
    Array.from({ length: sides + 1 }, (_, j) => {
      const a = (j / sides) * Math.PI * 2;
      // 背は +1、腹は -1
      return shape.vertex([x, lift + Math.cos(a) * height, Math.sin(a) * width], part, Math.cos(a));
    }),
  );
  for (const row of rows) shape.seam(row[0], row[sides]);
  shape.strip(rows);
}

/** 体長 1。イワシのような紡錘形で、尾びれは二股 */
export function realisticFishGeometry() {
  const shape = createShape();
  loft(
    shape,
    [
      [0.5, 0.004, 0.003],
      [0.41, 0.058, 0.033],
      [0.24, 0.106, 0.058],
      [0.05, 0.116, 0.06],
      [-0.16, 0.082, 0.04],
      [-0.33, 0.03, 0.014],
      [-0.4, 0.03, 0.008],
    ],
    6,
    PART.fish,
  );
  const tip = (at: number) => (i: number) => (i === at ? 1 : 0);
  for (const side of [-1, 1]) {
    shape.fan(
      [
        [-0.39, 0, 0],
        [-0.4, side * 0.03, 0],
        [-0.58, side * 0.15, 0],
        [-0.47, side * 0.02, 0],
      ],
      PART.fin,
      tip(2),
    );
    shape.fan(
      [
        [0.24, -0.04, side * 0.052],
        [0.09, -0.06, side * 0.13],
        [0.13, -0.075, side * 0.06],
      ],
      PART.fin,
      tip(1),
    );
  }
  shape.fan(
    [
      [0.1, 0.11, 0],
      [-0.02, 0.19, 0],
      [-0.08, 0.16, 0],
      [-0.1, 0.09, 0],
    ],
    PART.fin,
    (i) => (i === 1 || i === 2 ? 1 : 0),
  );
  shape.fan(
    [
      [-0.12, -0.085, 0],
      [-0.26, -0.052, 0],
      [-0.24, -0.11, 0],
    ],
    PART.fin,
    tip(2),
  );
  for (const side of [-1, 1]) {
    const z = side * 0.047;
    shape.fan(
      [
        [0.4, 0.015, z],
        [0.37, 0.045, z],
        [0.34, 0.015, z],
        [0.37, -0.015, z],
      ],
      PART.eye,
      () => 0,
    );
  }
  return shape.geometry();
}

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
 * 翼開長 4.8 のカモメに似た鳥。part.y は翼では付け根から先まで 0〜1、胴では背が 1 で腹が -1
 */
export function realisticBirdGeometry() {
  const shape = createShape();
  loft(
    shape,
    [
      [0.88, 0.07, 0.06, 0.07],
      [0.8, 0.125, 0.11, 0.07],
      [0.72, 0.15, 0.13, 0.06],
      [0.56, 0.135, 0.125, 0.035],
      [0.42, 0.175, 0.16, 0.015],
      [0.25, 0.23, 0.21],
      [0.05, 0.235, 0.215],
      [-0.15, 0.21, 0.19],
      [-0.34, 0.17, 0.15, 0.005],
      [-0.52, 0.115, 0.11, 0.01],
      [-0.72, 0.045, 0.085, 0.02],
      // 尾羽は薄く広げる
      [-0.92, 0.022, 0.17, 0.02],
      [-1.12, 0.006, 0.23, 0.02],
    ],
    8,
    PART.bird,
  );
  loft(
    shape,
    [
      [1.1, 0.012, 0.01, 0.05],
      [0.87, 0.048, 0.043, 0.065],
    ],
    6,
    PART.beak,
  );
  for (const side of [-1, 1]) {
    const z = side * 0.135;
    shape.fan(
      [
        [0.77, 0.1, z],
        [0.74, 0.125, z],
        [0.71, 0.1, z],
        [0.74, 0.075, z],
      ],
      PART.eye,
      () => 0,
    );
    for (const top of [1, -1]) {
      const rows = WING.map(([out, lead, trail, thick]) => {
        const span = (out - WING_ROOT) / (WING_TIP - WING_ROOT);
        return SECTION.map(([chord, share]) => {
          const bulge = thick * share;
          return shape.vertex(
            [lead + (trail - lead) * chord, 0.05 + bulge * (top === 1 ? 1 : -0.35), side * out],
            top === 1 ? PART.wing : PART.under,
            span,
            chord,
          );
        });
      });
      // 面の表が外を向く順に並べる
      shape.strip(side * top === -1 ? rows : [...rows].reverse());
    }
  }
  return shape.geometry();
}

/** 写実の魚と鳥の塗り。part と normal を受け取る */
export const REALISTIC_FRAGMENT = /* glsl */ `
in vec3 vPart;
in vec3 vNormal;

/** 鏡のような体に映る色。上は空、下は暗い海 */
vec3 surroundings(vec3 r) {
  vec3 sky = skyColor(normalize(vec3(r.x, max(r.y, .03), r.z)));
  // 海に映る側は、暗い銀に沈ませる
  vec3 sea = mix(waterDeep * waterLight(), ambientColor * .38, .55);
  return mix(sky, sea, 1. - smoothstep(-.6, .3, r.y));
}

vec3 fishColor(vec3 n, vec3 toEye, vec3 tint) {
  float side = vPart.y;
  vec3 bounce = reflect(-toEye, n);
  // 脇腹の鱗は少し上を向いていて、見下ろしても空を映す
  vec3 mirrored = surroundings(normalize(bounce + vec3(0., .35, 0.)));
  vec3 light = sunColor * max(dot(n, sunDir), 0.) + ambientColor;
  float shine = pow(max(dot(bounce, sunDir), 0.), 12.);
  if (vPart.x > ${PART.eye - 0.5}) return vec3(.01);
  if (vPart.x > ${PART.fin - 0.5}) {
    // ひれは向こう側の色が透ける
    vec3 behind = surroundings(-toEye);
    return mix(behind, tint * light * 1.4, .4 + .25 * (1. - vPart.y));
  }
  vec3 back = tint * light * .9 + mirrored * mix(tint, vec3(dot(tint, vec3(.33))), .4) * 1.1;
  vec3 silver = mirrored * vec3(.86, .9, .92) + vec3(.1, .12, .13) * light;
  float flank = 1. - smoothstep(.2, .62, side);
  // 腹は鱗が光を散らして、いちばん白い
  silver += light * vec3(.34, .36, .38) * (1. - smoothstep(-.8, .1, side));
  vec3 color = mix(back, silver, flank);
  // 背と腹の境の暗い筋
  color *= 1. - .3 * (1. - smoothstep(0., .16, abs(side - .5)));
  return color + sunColor * shine * (.25 + .9 * flank) * (.5 + 2.5 * vGlint) + mirrored * vGlint * flank * .5;
}

vec3 birdColor(vec3 n) {
  vec3 white = vec3(.8, .8, .78), mantle = vec3(.17, .2, .26), black = vec3(.035, .037, .045);
  vec3 base;
  if (vPart.x > ${PART.eye - 0.5}) base = black;
  else if (vPart.x > ${PART.beak - 0.5}) base = vec3(.75, .48, .08);
  else if (vPart.x > ${PART.wing - 0.5}) {
    float span = vPart.y, chord = vPart.z;
    bool under = vPart.x > ${PART.under - 0.5};
    base = under ? white * .95 : mantle * (1.05 - .25 * chord * step(.45, chord));
    // 初列風切は黒く、後ろの縁は白い
    float tip = smoothstep(.6, .74, span + .08 * chord);
    base = mix(base, black, tip * (under ? .75 : 1.));
    base = mix(base, white, smoothstep(.82, .9, chord) * (1. - smoothstep(.62, .72, span)));
    // 風切羽の 1 枚ずつの筋
    float feather = fract(span * 17. + chord * 2.2);
    // 遠くで 1 画素より細くなる筋はちらつくので消す
    float fine = 1. - smoothstep(.15, .45, fwidth(span * 17.));
    base *= 1. - .3 * fine * smoothstep(.55, .8, chord) * (1. - smoothstep(0., .22, abs(feather - .5)));
  } else base = mix(white, mantle, smoothstep(.45, .8, vPart.y));
  float wrap = max(dot(n, sunDir) * .75 + .25, 0.);
  return base * (sunColor * wrap + ambientColor * (.8 + .2 * n.y));
}
`;
