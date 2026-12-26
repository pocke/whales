import * as THREE from 'three';

/** 頂点の色分け */
export const BIRD_MARK = { body: 0, tip: 1, beak: 2, eye: 3, pupil: 4, belly: 5, tail: 6 };

/** BIRD_MARK の順の色。白は雲と淡い遠景に埋もれるので、体は赤くする */
export const BIRD_COLORS = [
  [0.86, 0.16, 0.1],
  [0.1, 0.08, 0.26],
  [1, 0.66, 0.08],
  [0.98, 0.98, 0.98],
  [0.02, 0.02, 0.02],
  [1, 0.86, 0.66],
  [0.55, 0.06, 0.1],
];

type Point = [number, number, number];

/** +x が前 */
export function storybookBirdGeometry(): THREE.InstancedBufferGeometry {
  const position: number[] = [];
  const wing: number[] = [];
  const mark: number[] = [];
  const triangle = (corners: Point[], kind: number, flap: (p: Point) => number = () => 0) => {
    for (const p of corners) {
      position.push(...p);
      wing.push(flap(p));
      mark.push(kind);
    }
  };
  const ball = (center: Point, radius: Point, around: number, rings: number, kind: (height: number) => number) => {
    // 塗り分けの境目がにじまないように、面ごとに 1 色にする
    const face = (corners: Point[]) => triangle(corners, kind((corners[0][1] + corners[1][1] + corners[2][1]) / 3));
    const at = (i: number, j: number): Point => {
      const lat = (j / rings) * Math.PI - Math.PI / 2;
      const lon = (i / around) * Math.PI * 2;
      return [
        center[0] + Math.sin(lat) * radius[0],
        center[1] + Math.cos(lat) * Math.cos(lon) * radius[1],
        center[2] + Math.cos(lat) * Math.sin(lon) * radius[2],
      ];
    };
    for (let i = 0; i < around; i++) {
      for (let j = 0; j < rings; j++) {
        if (j > 0) face([at(i, j), at(i + 1, j), at(i, j + 1)]);
        if (j < rings - 1) face([at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)]);
      }
    }
  };
  const fan = (center: Point, rim: Point[], kind: number, flap?: (p: Point) => number) => {
    for (let i = 0; i + 1 < rim.length; i++) triangle([center, rim[i], rim[i + 1]], kind, flap);
  };

  ball([-0.05, 0, 0], [0.85, 0.46, 0.42], 8, 6, (y) => (y < -0.18 ? BIRD_MARK.belly : BIRD_MARK.body));
  ball([0.82, 0.62, 0], [0.42, 0.42, 0.4], 8, 6, () => BIRD_MARK.body);

  const tip: Point = [1.9, 0.46, 0];
  const base: Point[] = [
    [1.14, 0.82, 0],
    [1.14, 0.52, 0.26],
    [1.14, 0.3, 0],
    [1.14, 0.52, -0.26],
    [1.14, 0.82, 0],
  ];
  fan(tip, base, BIRD_MARK.beak);

  for (const side of [-1, 1]) {
    const disc = (radius: number, out: number, forward: number, kind: number) => {
      const center: Point = [0.92 + forward, 0.76, side * out];
      const rim = Array.from({ length: 9 }, (_, i): Point => {
        const a = (i / 8) * Math.PI * 2;
        return [center[0] + Math.cos(a) * radius, center[1] + Math.sin(a) * radius, center[2] - side * radius * 0.2];
      });
      fan(center, rim, kind);
    };
    disc(0.23, 0.4, 0, BIRD_MARK.eye);
    disc(0.14, 0.43, 0.05, BIRD_MARK.pupil);

    // 体の中心からの距離と、前縁と後縁の位置。翼の面を起こし、先を上げて、後ろからも下からも幅が見えるようにする
    const sections = [
      [0.3, 0.35, -0.4],
      [0.85, 0.6, -0.5],
      [1.4, 0.55, -0.45],
      [1.85, 0.38, -0.32],
      [2.1, 0.12, -0.08],
    ];
    const at = (span: number, chord: number): Point => [chord * 0.75, 0.08 + chord * 0.66 + (span - 0.3) * 0.25, side * span];
    const flap = (p: Point) => (Math.abs(p[2]) - 0.3) / 1.8;
    for (let i = 0; i + 1 < sections.length; i++) {
      const [z0, front0, rear0] = sections[i];
      const [z1, front1, rear1] = sections[i + 1];
      const kind = i >= 2 ? BIRD_MARK.tip : BIRD_MARK.body;
      triangle([at(z0, front0), at(z1, front1), at(z0, rear0)], kind, flap);
      triangle([at(z0, rear0), at(z1, front1), at(z1, rear1)], kind, flap);
    }
  }

  const rim = Array.from({ length: 6 }, (_, i): Point => {
    const a = (i / 5 - 0.5) * 2;
    return [-1.5 + 0.18 * a * a, -0.38 + 0.12 * a * a, Math.sin(a) * 0.65];
  });
  fan([-0.7, 0.1, 0], rim, BIRD_MARK.tail);

  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('wing', new THREE.Float32BufferAttribute(wing, 1));
  geometry.setAttribute('mark', new THREE.Float32BufferAttribute(mark, 1));
  return geometry;
}
