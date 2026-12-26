import * as THREE from 'three';
import type { RiftPose } from '../sim/rift';
import { riftCracks, riftOutline, type RiftPoint } from '../sim/riftShape';
import { fullScreenTriangle, shader } from './material';
import type { RiftPass, View } from './renderer';

/** 裂け目の片側を描く画風の場面 */
export interface RiftSide extends View {
  clipped: THREE.Object3D;
  /** まだシーンに現れていない材質を、先に描いておくための対象 */
  warmUpTargets?(): THREE.Object3D;
  /** 場面の外で描く物 (画面全体の加工や焼き込み) */
  passes?(): WarmPass[];
}

/** 先に 1 回描いておく物。target を省くと、裂け目の奥と同じ形式のバッファに描く */
export interface WarmPass {
  object: THREE.Object3D;
  target?: THREE.WebGLRenderTarget;
}

/**
 * 形の頂点は、半幅と半高を 1 とした平面上の点 point と、そこから across の向きへ offset (m) ずらした位置。
 * 開いている途中で横に潰れても、縁の太さは変わらない
 */
const PLACE = /* glsl */ `
uniform vec2 halfSize;
in vec2 point, across;
in float offset;
vec4 place() {
  vec2 n = across * halfSize.yx;
  float l = length(n);
  vec2 p = point * halfSize + (l > 0. ? n / l * offset : vec2(0.));
  return projectionMatrix * viewMatrix * modelMatrix * vec4(p, 0., 1.);
}`;

interface Vertex {
  point: RiftPoint;
  across: RiftPoint;
  offset: number;
  /** 縁の光の強さ。0 で消える */
  glow: number;
}

function geometryOf(vertices: Vertex[], index: number[]) {
  const geometry = new THREE.BufferGeometry();
  const attribute = (name: string, size: number, values: number[]) =>
    geometry.setAttribute(name, new THREE.Float32BufferAttribute(values, size));
  attribute('point', 2, vertices.flatMap((v) => [...v.point]));
  attribute('across', 2, vertices.flatMap((v) => [...v.across]));
  attribute('offset', 1, vertices.map((v) => v.offset));
  attribute('glow', 1, vertices.map((v) => v.glow));
  // three は position が無いと描く頂点数を決められない
  attribute('position', 3, new Array(vertices.length * 3).fill(0));
  geometry.setIndex(index);
  return geometry;
}

/** 同じ頂点数の列を順に帯でつなぐ */
function strip(vertices: Vertex[], index: number[], rows: Vertex[][], closed: boolean) {
  const start = vertices.length;
  const width = rows[0].length;
  vertices.push(...rows.flat());
  for (let r = 0; r < rows.length - (closed ? 0 : 1); r++) {
    const a = start + r * width;
    const b = start + ((r + 1) % rows.length) * width;
    for (let i = 0; i < width - 1; i++) index.push(a + i, b + i, a + i + 1, b + i, b + i + 1, a + i + 1);
  }
}

function openingGeometry(outline: RiftPoint[]) {
  const vertices: Vertex[] = [[0, 0] as RiftPoint, ...outline].map((point) => ({ point, across: point, offset: 0, glow: 0 }));
  const index = outline.flatMap((_, i) => [0, i + 1, ((i + 1) % outline.length) + 1]);
  return geometryOf(vertices, index);
}

/**
 * 輪郭の角で、両隣の辺から同じ幅になる向きと倍率。
 * 半径の向きにずらすと、半径に近い向きの辺で帯の幅がなくなる
 */
function miter(outline: RiftPoint[], i: number): [RiftPoint, number] {
  const normal = (from: RiftPoint, to: RiftPoint) => {
    const x = to[1] - from[1];
    const y = from[0] - to[0];
    const l = Math.hypot(x, y);
    return [x / l, y / l] as const;
  };
  const a = normal(outline[(i + outline.length - 1) % outline.length], outline[i]);
  const b = normal(outline[i], outline[(i + 1) % outline.length]);
  const x = a[0] + b[0];
  const y = a[1] + b[1];
  const l = Math.hypot(x, y);
  return [[x / l, y / l], Math.min(2.2, l / Math.max(1e-3, x * a[0] + y * a[1]))];
}

/** 輪郭に沿う光の帯と、そこから外へ走るひび */
function edgeGeometry(outline: RiftPoint[], cracks: RiftPoint[][]) {
  const vertices: Vertex[] = [];
  const index: number[] = [];
  const profile: [offset: number, glow: number][] = [
    [-1.6, 0],
    [-0.45, 0.45],
    [0, 1],
    [0.45, 0.45],
    [2.6, 0],
  ];
  strip(
    vertices,
    index,
    outline.map((point, i) => {
      const [across, stretch] = miter(outline, i);
      return profile.map(([offset, glow]) => ({ point, across, offset: offset * stretch, glow }));
    }),
    true,
  );
  for (const crack of cracks) {
    const rows = crack.map((point, i) => {
      const [ax, ay] = crack[Math.max(0, i - 1)];
      const [bx, by] = crack[Math.min(crack.length - 1, i + 1)];
      const across: RiftPoint = [ay - by, bx - ax];
      const taper = 1 - i / (crack.length - 0.6);
      return [-1, 0, 1].map((side) => ({
        point,
        across,
        offset: side * 0.55 * taper,
        glow: side === 0 ? 0.55 + 0.4 * taper : 0,
      }));
    });
    strip(vertices, index, rows, false);
  }
  return geometryOf(vertices, index);
}

const depthVertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
${PLACE}
void main() {
  gl_Position = place();
  #include <logdepthbuf_vertex>
}`;

const clearFragment = /* glsl */ `
#include <logdepthbuf_pars_fragment>
out vec4 outColor;
void main() {
  #include <logdepthbuf_fragment>
  outColor = vec4(0.);
}`;

const edgeVertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
${PLACE}
in float glow;
out float vGlow;
out vec2 vPoint;
void main() {
  vGlow = glow;
  vPoint = point;
  gl_Position = place();
  #include <logdepthbuf_vertex>
}`;

// 明るい空でも暗い海でも見えるように、足し合わせではなく、白い芯と色の付いたにじみを重ねる
const edgeFragment = /* glsl */ `
#include <logdepthbuf_pars_fragment>
uniform float time;
in float vGlow;
in vec2 vPoint;
out vec4 outColor;
void main() {
  #include <logdepthbuf_fragment>
  float angle = atan(vPoint.y, vPoint.x);
  vec3 violet = vec3(.34, .2, .95), cyan = vec3(.12, .72, 1.), rose = vec3(1., .36, .6);
  float hue = sin(angle * 3. + time * 2.3);
  vec3 fringe = mix(violet, hue > 0. ? cyan : rose, abs(hue));
  float core = smoothstep(.6, .95, vGlow);
  float shimmer = .85 + .15 * sin(angle * 17. - time * 7.) * sin(length(vPoint) * 23. + time * 5.);
  vec3 color = mix(fringe, vec3(1.45, 1.5, 1.6), core) * shimmer;
  outColor = vec4(color, smoothstep(0., .8, vGlow));
}`;

// 窓の面は通さず、縁の芯だけが深度を残す
const edgeDepthFragment = /* glsl */ `
#include <logdepthbuf_pars_fragment>
in float vGlow;
out vec4 outColor;
void main() {
  #include <logdepthbuf_fragment>
  if (vGlow < .6) discard;
  outColor = vec4(0.);
}`;

/** 画面の上の位置と大きさ。-1〜1 で画面の端から端 (上が正) */
export interface ScreenShape {
  x: number;
  y: number;
  halfWidth: number;
  halfHeight: number;
}

/**
 * 開きかけの窓の、裂け目の面の上の形。画面の from の位置と大きさから、世界の裂け目の形へ広がる。
 * across は面に沿った横の向き、up は縦の、裂け目の中心からのずれ
 */
export function windowShape(
  pose: RiftPose,
  origin: { x: number; z: number },
  camera: THREE.Camera,
  from: ScreenShape,
  openness: number,
) {
  const center = new THREE.Vector3(pose.x - origin.x, pose.y, pose.z - origin.z);
  const normal = new THREE.Vector3(Math.cos(pose.yaw), 0, Math.sin(pose.yaw));
  const side = new THREE.Vector3(Math.sin(pose.yaw), 0, -Math.cos(pose.yaw));
  const eye = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
  /** 画面の点の先にある、裂け目の面の上の点 */
  const cast = (x: number, y: number) => {
    const ray = new THREE.Vector3(x, y, 0.5).unproject(camera).sub(eye);
    const reach = center.clone().sub(eye).dot(normal) / ray.dot(normal);
    if (!(reach > 0 && Number.isFinite(reach))) return null;
    const hit = ray.multiplyScalar(reach).add(eye).sub(center);
    return { across: hit.dot(side), up: hit.y };
  };
  const at = cast(from.x, from.y);
  const right = cast(from.x + from.halfWidth, from.y);
  const top = cast(from.x, from.y + from.halfHeight);
  const start = at && right && top
    ? { across: at.across, up: at.up, halfWidth: Math.abs(right.across - at.across), halfHeight: Math.abs(top.up - at.up) }
    : { across: 0, up: 0, halfWidth: pose.halfHeight * 0.14, halfHeight: pose.halfHeight * 0.1 };
  const mix = (a: number, b: number) => a * (1 - openness) + b * openness;
  return {
    across: mix(start.across, 0),
    up: mix(start.up, 0),
    halfWidth: mix(start.halfWidth, pose.halfWidth),
    halfHeight: mix(start.halfHeight, pose.halfHeight),
  };
}

/** root 以下の材質のうち change が戻し方を返したものだけを変え、描いた後で戻す */
function altered(
  root: THREE.Object3D,
  change: (material: THREE.Material) => (() => void) | undefined,
  draw: () => void,
) {
  const restores: (() => void)[] = [];
  // 同じ材質を 2 回変えると、2 回目は変えた後の値を元の値として覚える
  const materials = new Set<THREE.Material>();
  root.traverse((object) => {
    const { material } = object as THREE.Mesh;
    if (material instanceof THREE.Material) materials.add(material);
  });
  for (const material of materials) {
    const restore = change(material);
    if (restore) restores.push(restore);
  }
  try {
    draw();
  } finally {
    for (const restore of restores) restore();
  }
}

/** root 以下の、透ける材質の物か、それ以外の物だけを描く */
function only(root: THREE.Object3D, transparent: boolean, draw: () => void) {
  const hidden: THREE.Object3D[] = [];
  root.traverse((object) => {
    const { material } = object as THREE.Mesh;
    if (material instanceof THREE.Material && object.visible && material.transparent !== transparent) hidden.push(object);
  });
  for (const object of hidden) object.visible = false;
  try {
    draw();
  } finally {
    for (const object of hidden) object.visible = true;
  }
}

/**
 * 描いた所の色と alpha を 0 に近づける。形と深度は元の材質のまま。
 * 透ける物は濃さの分だけ削るので、残りの割合で奥の画風が混ざる
 */
export const punching = (root: THREE.Object3D, draw: () => void) =>
  altered(
    root,
    (material) => {
      const { blending, blendSrc, blendDst, transparent } = material;
      const keep = transparent ? THREE.OneMinusSrcAlphaFactor : THREE.ZeroFactor;
      Object.assign(material, { blending: THREE.CustomBlending, blendSrc: THREE.ZeroFactor, blendDst: keep });
      return () => Object.assign(material, { blending, blendSrc, blendDst });
    },
    draw,
  );

/** 描いたことのある物を、1 フレームでまとめて温める時間 (ミリ秒) */
const WARM_SLICE = 8;

/** 裏でコンパイルできる環境で、1 フレームに初めて描く物の数の上限と、数を 1 に戻すフレームの延び (ミリ秒) */
const BATCH_DRAWS = 8;
const DRAW_STRETCH = 8;

/** 選ばれた画風の用意で、描く物より先にコンパイルを頼んでおく数 */
const AHEAD = 4;
/**
 * compilesAside でない環境でまとめて頼むときの、1 回に頼む数。全部を一度に頼むと 1 秒を超えて止まる
 * ドライバーがあるので、少ない数から始める
 */
const BATCHES = [1, 2, 4, 8];
/** 頼んだ後のフレームが普段よりこれだけ長ければ、まとめて頼むのをやめる (ミリ秒) */
const STALLED = 50;

/**
 * ANGLE の Direct3D 版は、頼んだコンパイルを別のスレッドで進めて画面を止めないので、全部を一度に頼む。
 * WSL2 の Mesa のように、拡張があっても頼むだけで止まるドライバーと区別する
 */
function compilesAside(webgl: THREE.WebGLRenderer) {
  const gl = webgl.getContext();
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return /Direct3D/.test(String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)));
}

/** 裂け目の窓と縁。裂け目が開いている間の描画を受け持つ */
export function createRiftPortal(reversedDepth: boolean, samples: () => number = () => 4) {
  const halfSize = { value: new THREE.Vector2() };
  const time = { value: 0 };
  const near = reversedDepth ? 1 : -1;
  const far = reversedDepth ? 0 : 1;
  // 画面の中間バッファ (renderer.ts) と同じ形式。描画の状態は出力先の形式ごとに作られるので揃える
  const createBuffer = () =>
    new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      samples: samples(),
      resolveDepthBuffer: false,
      depthTexture: new THREE.DepthTexture(1, 1, THREE.FloatType),
    });
  const behind = createBuffer();
  /** 本体の描画先のサンプル数は、品質の段で変わる */
  function matched() {
    if (behind.samples !== samples()) {
      behind.samples = samples();
      behind.dispose();
    }
    return behind;
  }

  // 手前の画風: 窓の色を透明にして、面の深度を書く。面より奥の物は深度テストで落ちる
  const punch = new THREE.Mesh(
    new THREE.BufferGeometry(),
    shader({
      uniforms: { halfSize },
      vertexShader: depthVertex,
      fragmentShader: clearFragment,
      side: THREE.DoubleSide,
      blending: THREE.NoBlending,
    }),
  );

  // 奥の画風: 画面全体を一番手前の深度にしてから、窓の中だけを一番奥に戻すと、窓の外の画素は塗られない
  const depthOnly = {
    side: THREE.DoubleSide,
    colorWrite: false,
    depthFunc: THREE.AlwaysDepth,
    fragmentShader: 'out vec4 outColor; void main() { outColor = vec4(0.); }',
  };
  const blind = fullScreenTriangle(
    shader({ ...depthOnly, vertexShader: `void main() { gl_Position = vec4(position.xy, ${near}., 1.); }` }),
  );
  blind.renderOrder = 0;
  const opening = new THREE.Mesh(
    punch.geometry,
    shader({
      ...depthOnly,
      uniforms: { halfSize },
      vertexShader: `${PLACE}\nvoid main() { gl_Position = place(); gl_Position.z = ${far}. * gl_Position.w; }`,
      // 奥が 1 の深度では、頂点で z = w にしても補間で 1 をわずかに下回る画素ができ、深度 1 で描く空がそこで落ちる
      fragmentShader: /* glsl */ `
        out vec4 outColor;
        void main() {
          outColor = vec4(0.);
          #ifndef USE_REVERSED_DEPTH_BUFFER
          gl_FragDepth = 1.;
          #endif
        }`,
    }),
  );
  opening.renderOrder = 1;

  const edge = new THREE.Mesh(
    new THREE.BufferGeometry(),
    shader({
      uniforms: { halfSize, time },
      vertexShader: edgeVertex,
      fragmentShader: edgeFragment,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
    }),
  );

  // 写実の雲は深度を読んで打ち切るので、縁の芯の深度がないと、縁が遠景の上の雲に塗りつぶされる
  const edgeDepth = new THREE.Mesh(
    edge.geometry,
    shader({
      uniforms: { halfSize, time },
      vertexShader: edgeVertex,
      fragmentShader: edgeDepthFragment,
      side: THREE.DoubleSide,
      colorWrite: false,
    }),
  );

  const meshes = [punch, opening, edge, edgeDepth];
  for (const mesh of meshes) mesh.frustumCulled = false;
  const punchScene = new THREE.Scene().add(punch);
  const maskScene = new THREE.Scene().add(blind, opening);
  const size = new THREE.Vector2();

  function shape(seed: number) {
    const outline = riftOutline(seed);
    for (const mesh of meshes) mesh.geometry.dispose();
    punch.geometry = opening.geometry = openingGeometry(outline);
    edge.geometry = edgeDepth.geometry = edgeGeometry(outline, riftCracks(seed, outline));
  }

  function pass(current: RiftSide, next: RiftSide): RiftPass {
    return {
      next,
      buffer: matched(),
      drawNext(webgl, camera) {
        // 裂け目を越えた体は窓の外からも見えるので、窓の外を塞ぐ前に描いて色を残す
        webgl.setClearAlpha(0);
        webgl.render(next.clipped, camera);
        webgl.setClearAlpha(1);
        webgl.autoClear = false;
        webgl.render(maskScene, camera);
        webgl.render(next.scene, camera);
        webgl.autoClear = true;
      },
      drawCurrent(webgl, camera) {
        webgl.render(punchScene, camera);
        webgl.autoClear = false;
        // 雲は深度を書かないので、打ち抜きより後に重ねる。潮より上に描くのは、裂け目が無いときの順と同じ
        const draw = (root: THREE.Object3D, transparent: boolean) => () =>
          only(root, transparent, () => webgl.render(root, camera));
        draw(current.scene, false)();
        punching(next.clipped, draw(next.clipped, false));
        punching(next.clipped, draw(next.clipped, true));
        draw(current.scene, true)();
        webgl.render(edge, camera);
        if (current.composite) webgl.render(edgeDepth, camera);
        webgl.autoClear = true;
      },
    };
  }

  /** 一度描いた材質。コンパイル済みなので、まとめて描いても長く止まらない */
  let drawn = new WeakSet<THREE.Material>();
  const materialsOf = (object: THREE.Object3D) => {
    const materials: THREE.Material[] = [];
    object.traverse((child) => void materials.push(...[(child as THREE.Mesh).material ?? []].flat()));
    return materials;
  };

  /** コンパイルを頼んだことのある材質 */
  let asked = new WeakSet<THREE.Material>();
  const ask = (object: THREE.Object3D) => {
    for (const material of materialsOf(object)) asked.add(material);
  };
  /** 隠れた物と数が 0 の物は、描いても何も描かれないので、描いたことにしない */
  const mark = (object: THREE.Object3D) =>
    object.traverseVisible((child) => {
      const { geometry, material, count } = child as THREE.InstancedMesh;
      if (count === 0 || (geometry as THREE.InstancedBufferGeometry | undefined)?.instanceCount === 0) return;
      for (const one of [material ?? []].flat()) drawn.add(one);
    });

  /** コンパイルしてから、その時点で draw() が true なら 1 回描いて true を返す。target がある物は、同じ形式の 1 画素の複製に描いて、本物を大きくしない */
  async function warmOne(
    webgl: THREE.WebGLRenderer,
    camera: THREE.PerspectiveCamera,
    { object, target }: WarmPass,
    buffer: THREE.WebGLRenderTarget,
    between?: () => Promise<unknown>,
    draw: () => boolean = () => true,
  ) {
    const scratch = target?.clone();
    scratch?.setSize(1, 1);
    const output = scratch ?? buffer;
    try {
      // シェーダーの種類は出力先で決まるので、描く先を指定してからコンパイルする
      webgl.setRenderTarget(output);
      const compiled = webgl.compileAsync(object, camera);
      ask(object);
      webgl.setRenderTarget(null);
      await compiled;
      await between?.();
      if (!draw()) return false;
      webgl.setRenderTarget(output);
      webgl.render(object, camera);
      mark(object);
      return true;
    } finally {
      webgl.setRenderTarget(null);
      scratch?.dispose();
    }
  }

  const parallel = (webgl: THREE.WebGLRenderer) => webgl.extensions.has('KHR_parallel_shader_compile');

  /** コンパイルを頼むだけで、終わりを待たない。裏でコンパイルできる環境なら、何個もまとめて進む */
  function request(webgl: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, { object, target }: WarmPass, buffer: THREE.WebGLRenderTarget) {
    const scratch = target?.clone();
    scratch?.setSize(1, 1);
    try {
      webgl.setRenderTarget(scratch ?? buffer);
      void webgl.compileAsync(object, camera);
      ask(object);
    } finally {
      webgl.setRenderTarget(null);
      scratch?.dispose();
    }
  }

  const fresh = ({ object }: WarmPass) => !materialsOf(object).every((m) => drawn.has(m));
  const unasked = (item: WarmPass) => fresh(item) && !materialsOf(item.object).every((m) => asked.has(m));

  /** next を描くのに使う物。使い終わったら dispose を呼ぶ */
  function passesOf(next: RiftSide) {
    const passes: WarmPass[] = [punch, blind, opening, edge, edgeDepth].map((object) => ({ object }));
    next.scene.traverse((object) => void ((object as THREE.Mesh).isMesh && passes.push({ object })));
    const samples = next.warmUpTargets?.().children ?? [];
    // 同じ材質は先に描いた方の形式で用意されるので、描き先の決まっている物を先にする
    passes.push(...(next.passes?.() ?? []), ...samples.map((object) => ({ object })));
    return {
      passes,
      dispose: () => {
        for (const sample of samples) (sample as THREE.Mesh).geometry.dispose();
      },
    };
  }

  return {
    shape,
    pass,
    /** 用意したシェーダーが失われたときに、記録を捨てる */
    forget() {
      drawn = new WeakSet();
      asked = new WeakSet();
    },
    /**
     * 裏でコンパイルできる環境では、next のシェーダーを、完了を待たずに全部頼む。compilesAside でない環境は、
     * 少しずつ頼み、頼むだけでフレームが延びたら途中でやめる。残りは warmUp が少しずつ先に頼む
     */
    async requestAll(webgl: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, next: RiftSide, wanted: () => boolean) {
      if (!parallel(webgl)) return;
      const buffer = createBuffer();
      const { passes, dispose } = passesOf(next);
      try {
        const rest = passes.filter(unasked);
        if (rest.length === 0) return;
        if (compilesAside(webgl)) {
          for (const item of rest) request(webgl, camera, item, buffer);
          return;
        }
        const frame = () => new Promise<number>(requestAnimationFrame);
        let last = await frame();
        if (!wanted()) return;
        let now = await frame();
        const intervals: number[] = [];
        for (let i = 0; i < 3 && wanted(); i++) {
          last = now;
          now = await frame();
          intervals.push(now - last);
        }
        // 直前に場面を作った余波の 1 フレームを、普段とみなさない
        const usual = intervals.sort((a, b) => a - b)[1]!;
        for (let turn = 0; rest.length > 0 && wanted(); turn++) {
          for (const item of rest.splice(0, BATCHES[Math.min(turn, BATCHES.length - 1)])) request(webgl, camera, item, buffer);
          // 別のプロセスでの作業は、頼んだ次のフレームより後に画面を止めることもある
          let longest = 0;
          for (let i = 0; i < 2; i++) {
            last = now;
            now = await frame();
            longest = Math.max(longest, now - last);
          }
          if (longest - usual > STALLED) return;
        }
      } finally {
        buffer.dispose();
        dispose();
      }
    },
    /**
     * 裂け目を開く瞬間に止まらないように、画面の外へ先に描く。初めて描く材質は、フレームを譲りながら分散する。
     * 裏でコンパイルできる環境では、フレームが延びない間、1 フレームに描く数を増やす
     */
    async warmUp(
      webgl: THREE.WebGLRenderer,
      camera: THREE.PerspectiveCamera,
      current: RiftSide,
      next: RiftSide,
      /** false を返すようになったら打ち切る */
      wanted: () => boolean = () => true,
      /** 描き終えた物の割合 (0〜1) を受け取る */
      onProgress: (done: number) => void = () => {},
      /** true を返す物は、ここでは待たない */
      skip: (object: THREE.Object3D) => boolean = () => false,
      /** 画面の大きさで next を描く直前に呼ぶ */
      beforeWhole: () => void = () => {},
    ) {
      const buffer = createBuffer();
      const { passes, dispose } = passesOf(next);
      try {
        const frame = () => new Promise<number>(requestAnimationFrame);
        // 何も描かないフレームの長さを、延びを調べる基準にする
        let last = parallel(webgl) ? await frame() : 0;
        let usual = parallel(webgl) ? (await frame()) - last : 0;
        last += usual;
        let slice = performance.now();
        /** このフレームで初めて描いてよい数と、描いた数 */
        let quota = 1;
        let count = 0;
        for (const [i, item] of passes.entries()) {
          if (!wanted()) return;
          if (skip(item.object)) continue;
          const later = passes[i + AHEAD - 1];
          if (i > 0 && parallel(webgl) && later && unasked(later)) request(webgl, camera, later, buffer);
          const first = fresh(item);
          await warmOne(webgl, camera, item, buffer);
          onProgress((i + 1) / passes.length);
          if (first) count++;
          if (performance.now() - slice < WARM_SLICE && count < quota) continue;
          const now = await frame();
          if (parallel(webgl)) {
            // 基準のフレームがたまたま長くても、後の短いフレームで下がる
            usual = Math.min(usual, now - last);
            quota = now - last - usual > DRAW_STRETCH ? 1 : Math.min(BATCH_DRAWS, quota * 2);
          }
          last = now;
          count = 0;
          slice = performance.now();
        }
        if (!wanted()) return;
        // 焼き込みは、シェーダーを上で用意してから呼ぶ。先に呼ぶとコンパイルを同期で待つ
        next.prepare?.(webgl, camera);
        // 焼き込みと画面の大きさの描画は重いので、フレームを分ける
        await new Promise(requestAnimationFrame);
        if (!wanted()) return;
        // 写実の雲は合成する大きさのバッファを持つので、合成まで画面の大きさで 1 回通す
        const { drawNext, drawCurrent } = pass(current, next);
        webgl.getDrawingBufferSize(size);
        matched().setSize(size.x, size.y);
        behind.resolveDepthBuffer = next.composite !== undefined;
        beforeWhole();
        webgl.setRenderTarget(behind);
        drawNext(webgl, camera, behind);
        next.composite?.(webgl, camera, behind);
        webgl.setRenderTarget(null);
        await new Promise(requestAnimationFrame);
        if (!wanted()) return;
        webgl.setRenderTarget(buffer);
        drawCurrent(webgl, camera, buffer);
        webgl.setRenderTarget(null);
        // 描いた物の処理は別のプロセスで後から走り、画面を止める。裂け目が開いてから止まらないように、ここで待つ
        for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
      } finally {
        buffer.dispose();
        dispose();
      }
    },
    /** 頼んだシェーダーが、画面を止めずに裏でコンパイルされる */
    aside: (webgl: THREE.WebGLRenderer) => parallel(webgl) && compilesAside(webgl),
    ready: (material: THREE.Material) => drawn.has(material),
    /** コンパイルを待って、画面の外へ 1 回描く */
    async draw(webgl: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, object: THREE.Object3D) {
      const buffer = createBuffer();
      try {
        await warmOne(webgl, camera, { object }, buffer, () => new Promise(requestAnimationFrame));
      } finally {
        buffer.dispose();
      }
    },
    /** どのキャッシュにも無い小さなシェーダーを 1 つ作る。コンパイルで画面が止まる環境かを調べるのに使う */
    async probe(webgl: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera) {
      const object = new THREE.Mesh(
        new THREE.PlaneGeometry(),
        shader({
          defines: { NONCE: Math.random().toFixed(8) },
          vertexShader: 'void main() { gl_Position = vec4(position, 1.); }',
          fragmentShader: 'out vec4 outColor; void main() { outColor = vec4(NONCE); }',
        }),
      );
      const buffer = createBuffer();
      try {
        // 泳いでいる間に呼ぶので、描かない
        await warmOne(webgl, camera, { object }, buffer, undefined, () => false);
      } finally {
        buffer.dispose();
        object.geometry.dispose();
        object.material.dispose();
      }
    },
    /**
     * 切り替える前に、next のシェーダーだけを少しずつ用意する。画面の大きさの描画先は確保しない。
     * 1 つずつ run に渡し、run が false を返したら打ち切って false を返す
     */
    async prewarm(
      webgl: THREE.WebGLRenderer,
      camera: THREE.PerspectiveCamera,
      next: RiftSide,
      run: (work: () => Promise<void>) => Promise<boolean>,
      /** コンパイルを同時に頼んでおく数。裏でコンパイルできる環境でだけ、2 以上が効く */
      ahead: () => number = () => 1,
      /** false の間は、コンパイルだけする。最初の描画は画面を止めることがある */
      draw: () => boolean = () => true,
    ) {
      if (!punch.geometry.getAttribute('point')) shape(0);
      const buffer = createBuffer();
      const { passes, dispose } = passesOf(next);
      // 泳いでいて止まる環境かどうかを早く見分けられるように、小さいシェーダーから作る
      const size = (item: WarmPass) =>
        materialsOf(item.object).reduce((total, m) => {
          const { vertexShader = '', fragmentShader = '' } = m as THREE.ShaderMaterial;
          return total + vertexShader.length + fragmentShader.length;
        }, 0);
      try {
        const queue = passes.filter(draw() ? fresh : unasked).sort((a, b) => size(a) - size(b));
        const requested = new Set<WarmPass>();
        const drawing = draw();
        /** 描くつもりで始めて、描けなかった物がある */
        let missed = false;
        for (const [i, item] of queue.entries()) {
          if (!fresh(item)) continue;
          // 描かないときは、同じ材質をもう頼んであれば何も残っていない。先に頼んだ物は、ここで終わりを待つ
          if (!draw() && !requested.has(item) && !unasked(item)) continue;
          const work = async () => {
            // この物の材質は下で頼むので、同じ材質の物を先に頼む列に入れない
            ask(item.object);
            for (const later of parallel(webgl) ? queue.slice(i + 1, i + ahead()) : []) {
              if (requested.has(later) || !unasked(later)) continue;
              requested.add(later);
              request(webgl, camera, later, buffer);
            }
            // 頼むフレームと、できあがったものを使うフレームを分ける
            if (!(await warmOne(webgl, camera, item, buffer, () => new Promise(requestAnimationFrame), draw)) && drawing) missed = true;
          };
          if (!(await run(work))) return false;
        }
        return !missed;
      } finally {
        buffer.dispose();
        dispose();
      }
    },
    place(
      pose: RiftPose,
      origin: { x: number; z: number },
      openness: number,
      seconds: number,
      camera: THREE.Camera,
      from: ScreenShape,
    ) {
      const { across, up, halfWidth, halfHeight } = windowShape(pose, origin, camera, from, openness);
      const x = pose.x - origin.x + Math.sin(pose.yaw) * across;
      const z = pose.z - origin.z - Math.cos(pose.yaw) * across;
      halfSize.value.set(halfWidth, halfHeight);
      time.value = seconds;
      for (const mesh of meshes) {
        mesh.position.set(x, pose.y + up, z);
        mesh.rotation.y = Math.PI / 2 - pose.yaw;
      }
      // 面と同じ深度にならないように、縁は少し手前に置く
      for (const mesh of [edge, edgeDepth]) {
        mesh.position.x -= Math.cos(pose.yaw) * 0.15;
        mesh.position.z -= Math.sin(pose.yaw) * 0.15;
      }
    },
    /** 切り替えていない間は、奥の画風を描くバッファを持たない */
    release() {
      behind.dispose();
    },
  };
}
