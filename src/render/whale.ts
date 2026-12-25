import * as THREE from 'three';
import { bodyPitch, swimAmplitude, type Vec3, type WhaleState } from '../sim/flight';
import { clamp } from '../sim/math';
import { HEAD_PIVOT, type Individual } from '../whale/individual';
import type { Lod, WhaleMeshData } from '../whale/buildMesh';
import type { LoadedMesh, WhaleMeshes } from '../whale/loadMesh';
import { bladeFrame, type FinKind } from '../whale/shape';
import { PALETTES, skinGlsl, type Palette, type Rgb } from '../whale/skin';
import { shapeOf, SPECIES, type SpeciesId } from '../whale/species';
import { tuskAxis } from '../whale/tusk';
import { COMMON } from './glsl';
import { shader, type Lighting } from './material';
import { orientBody } from './orientation';
import { styleDefines, type StyleId } from './style';

/** 描く 1 頭。位置は world.origin からの相対座標 */
export interface WhaleInstance {
  individual: Individual;
  position: Vec3;
  /** 向きは WhaleState と同じ定義 */
  yaw: number;
  pitch: number;
  roll: number;
  swimPhase: number;
  /** しなりの強さ。1 前後 */
  swimStrength: number;
  turnBend: number;
  /** 0..1。1 未満はディザで透かすので、並べ替えが要らない */
  opacity: number;
  /** 指定しないと距離で粗さを選ぶ */
  lod?: Exclude<Lod, 'lowPoly'>;
  /** 口を開ける、体をひねる、光る、尾を上げる仕草のための値。まだ使っていない */
  extra?: [number, number, number, number];
}

export const playerInstance = (whale: WhaleState, individual: Individual): WhaleInstance => ({
  individual,
  position: whale.position,
  yaw: whale.yaw,
  pitch: bodyPitch(whale),
  roll: whale.roll,
  swimPhase: whale.swimPhase,
  swimStrength: swimAmplitude(whale.speed),
  turnBend: clamp(whale.yawRate, -0.6, 0.6) * 0.7,
  opacity: 1,
  lod: 'near',
});

/** 距離が体長の何倍かで粗さを選ぶ */
export const lodFor = (distance: number, length: number) =>
  distance < 10 * length ? 'near' : distance < 40 * length ? 'mid' : 'far';

const vertexShader = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
uniform float bodyLength;
uniform vec4 parts; // 背びれの付け根の高さと長さ、胸びれの付け根の z と長さ
uniform vec3 tuskRoot, tuskAxis;
in vec4 fin;
in vec4 iPlace, iQuat, iSwim, iTraits, iShape;
out vec3 vObject, vObjectNormal, vNormal, vWorld;
out vec4 vFin;
flat out vec4 vTraits;
flat out float vOpacity;
out float vFinEdge;

vec3 turn(vec4 r, vec3 v) { return v + 2. * cross(r.xyz, cross(r.xyz, v) + r.w * v); }

void main() {
  vec3 p = position, n = normal;
  float L = bodyLength;
  vec4 f = fin;
  float flipperOut = clamp((abs(p.z) - parts.z) / parts.w, 0., 1.);
  float dorsalUp = clamp((p.y - parts.x) / parts.y, 0., 1.3);
  vFinEdge = max(max(f.x * flipperOut, f.y * clamp(abs(p.z) / (.13 * L), 0., 1.)), f.z * dorsalUp);

  if (f.w > .5) p += tuskAxis * dot(p - tuskRoot, tuskAxis) * (iShape.w - 1.);
#if SPECIES == 2
  float pivot = ${HEAD_PIVOT} * L;
  if (p.x > pivot) {
    p.yz *= mix(1., iShape.z, smoothstep(pivot, pivot + .12 * L, p.x));
    p.x = pivot + (p.x - pivot) * iShape.z;
  }
#endif
  float rise = dorsalUp * parts.y * f.z;
  p.y += rise * (iShape.x - 1.);
  p.x -= rise * dorsalUp * iShape.y;

  float phase = iSwim.x;
  p.y += f.x * flipperOut * parts.w * (.19 * sin(phase * .5 + .6) + .05);

  // しなりと旋回の曲げ。法線はせん断の逆転置で合わせる
  float u = p.x / L;
  float k = clamp((.21 - u) / .71, 0., 1.);
  float a = iSwim.y * L / 14.;
  float wave = phase + u * 3.9;
  float slope = (k > 0. && k < 1. ? -2. * a * k / (.71 * L) * sin(wave) : 0.) + a * k * k * 3.9 / L * cos(wave);
  p.y += a * k * k * sin(wave);
  n.x -= slope * n.y;
  p.z += iSwim.z * u * u * L * .28;
  n.x -= iSwim.z * u * .56 * n.z;

  vObject = position / L;
  vObjectNormal = normal;
  vFin = fin;
  vTraits = iTraits;
  vOpacity = iSwim.w;
  vNormal = turn(iQuat, normalize(n));
  vWorld = turn(iQuat, p * iPlace.w) + iPlace.xyz;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.);
  #include <logdepthbuf_vertex>
}`;

const fragmentShader = (species: SpeciesId) => /* glsl */ `
#include <logdepthbuf_pars_fragment>
${COMMON}
${skinGlsl(species)}
uniform float bodyLength, eyeRadius;
uniform vec3 backColor, bellyColor, midColor, scarColor;
in vec3 vObject, vObjectNormal, vNormal, vWorld;
in vec4 vFin;
flat in vec4 vTraits;
flat in float vOpacity;
in float vFinEdge;
out vec4 outColor;

void main() {
  #include <logdepthbuf_fragment>
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 q = vObject;
  vec3 dx = dFdx(vWorld), dy = dFdy(vWorld);
  float px = length(fwidth(q));
#if STYLE == 1
  vec3 N = normalize(cross(dx, dy));
  if (dot(N, V) < 0.) N = -N;
  float soft = max(px, .0015);
#else
  vec3 N = normalize(vNormal);
  float soft = max(px, STYLE == 2 ? .012 : STYLE == 3 ? .006 : .0015);
#endif
  Skin k = skin(q, vObjectNormal, vFin, vFinEdge, vTraits, px, soft);

#if STYLE == 3
  k.bump += (noise3(q * 190.) - .5) * .0005 * (1. - faded(px, 190.));
#endif
#if STYLE >= 2
  {
    float b = (k.bump - (STYLE == 3 ? k.line * .0012 : 0.)) * bodyLength;
    float bx = dFdx(b), by = dFdy(b);
    vec3 r1 = cross(dy, N), r2 = cross(N, dx);
    float det = dot(dx, r1);
    float fade = 1. - faded(px, 90.);
    if (abs(det) > 1e-9) N = normalize(abs(det) * N - fade * sign(det) * (bx * r1 + by * r2));
  }
#endif

  vec3 color = mix(backColor, bellyColor, clamp(k.light, 0., 1.));
  color = mix(color, midColor, clamp(k.mid, 0., 1.));
  color = mix(color, scarColor, clamp(k.scar, 0., 1.));
#if STYLE == 3
  color *= .8 + .4 * noise3(q * 46. + vTraits.x * 37.);
  color *= 1. - .5 * clamp(k.line, 0., .8);
#elif STYLE == 1
  color *= 1. - .3 * clamp(k.line, 0., .8);
#else
  color *= .93 + .14 * noise3(q * 17. + vTraits.x * 37.);
  color *= 1. - .6 * clamp(k.line, 0., .8);
#endif

  vec2 at = vec2(.5 - q.x, q.y) - EYE;
  float onSide = step(.02, abs(q.z)) * (1. - step(.3, vFin.x));
  float d = length(at * vec2(.85, 1.));
  float aa = max(px * .7, eyeRadius * .08);
  float eye = onSide * (1. - smoothstep(eyeRadius - aa, eyeRadius + aa, d));
#if STYLE != 3
  float ring = onSide * (1. - smoothstep(eyeRadius * 1.55 - aa, eyeRadius * 1.55 + aa, d));
  color = mix(color, mix(color, vec3(.72), .65), ring);
#endif
  color = mix(color, vec3(.008), eye);
  float glint = onSide * (1. - smoothstep(eyeRadius * .3 - aa, eyeRadius * .3 + aa, length(at + vec2(eyeRadius * .3, -eyeRadius * .35))));
  if (vFin.w > .5) color = scarColor * (.82 + .18 * noise3(q * vec3(40., 200., 200.)));

  float l = dot(N, sunDir);
  float up = N.y * .5 + .5;
#if STYLE == 0
  float toon = smoothstep(.02, .12, l) * .7 + smoothstep(.5, .62, l) * .3;
  color *= sunColor * toon * .85 + ambientColor * mix(.75, 1.05, up);
  float rim = pow(clamp(1. - dot(N, V), 0., 1.), 3.);
  color += skyColor(vec3(0., .3, .95)) * smoothstep(.35, .5, rim) * .28;
#elif STYLE == 1
  color *= sunColor * max(l, 0.) * .85 + ambientColor * mix(.75, 1.05, up);
#elif STYLE == 2
  color *= sunColor * smoothstep(-.3, .75, l) * .8 + ambientColor * mix(.95, 1.2, up);
  float rim = pow(clamp(1. - dot(N, V), 0., 1.), 2.);
  color = mix(color, skyColor(vec3(0., .2, .97)), rim * .4);
#else
  float occlusion = mix(.55, 1., smoothstep(-1., .4, N.y));
  color *= sunColor * max(l, 0.) + ambientColor * mix(.35, 1., up);
  vec3 H = normalize(V + sunDir);
  float fresnel = .03 + .6 * pow(clamp(1. - dot(N, V), 0., 1.), 5.);
  vec3 R = reflect(-V, N);
  color += skyColor(normalize(vec3(R.x, abs(R.y) + .02, R.z))) * fresnel * .5 * occlusion;
  float nh = max(dot(N, H), 0.);
  color += sunColor * step(0., l) * (pow(nh, 45.) * .08 + pow(nh, 160.) * .07);
#endif
  color = mix(color, sunColor * .4 + ambientColor * .5, eye * glint);
  outColor = vec4(applyFog(color, vWorld), 1);
  // 微分は discard の後だと値が定まらないので、最後に捨てる
  if (vOpacity < 1. && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) >= vOpacity) discard;
}`;

const linear = (c: Rgb): Rgb => c.map((v) => v ** 2.2) as Rgb;

/** 画風ごとの色。ローポリと水彩は絵本の色を白へ寄せる */
export function paletteFor(species: SpeciesId, style: StyleId): Palette {
  const { painted, realistic } = PALETTES[species];
  if (style === 'realistic') return realistic;
  const paper: Rgb = [0.94, 0.91, 0.87];
  const toPaper = style === 'lowPoly' ? 0.08 : style === 'watercolor' ? 0.2 : 0;
  const wash = (c: Rgb) => linear(c.map((v, i) => v + (paper[i] - v) * toPaper) as Rgb);
  return { back: wash(painted.back), belly: wash(painted.belly), mid: wash(painted.mid), scar: wash(painted.scar) };
}

const EYE_RADIUS: Record<SpeciesId, number> = { blue: 0.0052, humpback: 0.0095, sperm: 0.0065, orca: 0.0085, narwhal: 0.01 };

function materialFor(lighting: Lighting, style: StyleId, species: SpeciesId, variant: string) {
  const shape = shapeOf(species, variant);
  const L = shape.length;
  const blade = (kind: FinKind) => bladeFrame(shape, shape.blades.find((b) => b.kind === kind)!);
  const dorsal = blade('dorsal');
  const flipper = blade('flipper');
  const tusk = shape.tusk ? tuskAxis(shape) : { origin: [0, 0, 0], axis: [1, 0, 0] };
  const palette = paletteFor(species, style);
  const color = (c: Rgb) => ({ value: new THREE.Vector3(...c) });
  return shader({
    defines: { ...styleDefines(style), SPECIES: Object.keys(SPECIES).indexOf(species) },
    uniforms: {
      ...lighting,
      bodyLength: { value: L },
      eyeRadius: { value: EYE_RADIUS[species] * (style === 'realistic' ? 0.65 : 1) },
      parts: { value: new THREE.Vector4(dorsal.origin[1], dorsal.length, Math.abs(flipper.origin[2]), flipper.length) },
      tuskRoot: { value: new THREE.Vector3(...tusk.origin) },
      tuskAxis: { value: new THREE.Vector3(...tusk.axis) },
      backColor: color(palette.back),
      bellyColor: color(palette.belly),
      midColor: color(palette.mid),
      scarColor: color(palette.scar),
    },
    vertexShader,
    fragmentShader: fragmentShader(species),
  });
}

const ATTRIBUTES = ['iPlace', 'iQuat', 'iSwim', 'iTraits', 'iShape', 'iExtra'] as const;
const STRIDE = ATTRIBUTES.length * 4;

type Shared = Record<'position' | 'normal' | 'fin' | 'index', THREE.BufferAttribute>;
// 頂点のバッファは画風の間で 1 つを使い回す
const sharedAttributes = new WeakMap<WhaleMeshData, Shared>();

function attributesOf(data: WhaleMeshData): Shared {
  let shared = sharedAttributes.get(data);
  if (!shared) {
    shared = {
      position: new THREE.BufferAttribute(data.positions, 3),
      normal: new THREE.BufferAttribute(data.normals, 3),
      fin: new THREE.BufferAttribute(data.fins, 4),
      index: new THREE.BufferAttribute(data.indices, 1),
    };
    sharedAttributes.set(data, shared);
  }
  return shared;
}

interface Batch {
  mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  buffer: THREE.InstancedInterleavedBuffer;
  count: number;
}

export function createWhaleView(lighting: Lighting, style: StyleId, meshes: WhaleMeshes) {
  const group = new THREE.Group();
  const materials = new Map<string, THREE.ShaderMaterial>();
  const batches = new Map<string, Batch>();
  const orientation = new THREE.Object3D();
  const requested = new Set<string>();
  const failures = new Map<string, number>();

  const createBatch = (data: WhaleMeshData, material: THREE.ShaderMaterial, capacity: number): Batch => {
    const geometry = new THREE.InstancedBufferGeometry();
    const { index, ...vertex } = attributesOf(data);
    for (const [name, attribute] of Object.entries(vertex)) geometry.setAttribute(name, attribute);
    geometry.setIndex(index);
    const buffer = new THREE.InstancedInterleavedBuffer(new Float32Array(capacity * STRIDE), STRIDE);
    buffer.setUsage(THREE.DynamicDrawUsage);
    ATTRIBUTES.forEach((name, i) => geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(buffer, 4, i * 4)));
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    group.add(mesh);
    return { mesh, buffer, count: 0 };
  };

  const disposeGeometry = ({ mesh }: Batch) => {
    // geometry の dispose は全属性の GL バッファを消すので、共有している属性は先に外す
    for (const name of ['position', 'normal', 'fin']) mesh.geometry.deleteAttribute(name);
    mesh.geometry.setIndex(null);
    mesh.geometry.dispose();
  };

  // 目当ての粗さがまだ無ければ生成を頼み、できている中で近いもので描く
  const meshFor = (species: SpeciesId, variant: string, lod: Lod): [Lod, LoadedMesh] | undefined => {
    const wanted = meshes.get(species, variant, lod);
    if (wanted) return [lod, wanted];
    const key = `${species} ${variant} ${lod}`;
    // 毎フレーム呼ばれるので、失敗し続けるメッシュは 3 回で諦める
    if (!requested.has(key) && (failures.get(key) ?? 0) < 3) {
      requested.add(key);
      meshes.load(species, variant, lod).catch((error: unknown) => {
        failures.set(key, (failures.get(key) ?? 0) + 1);
        requested.delete(key);
        console.error(error);
      });
    }
    for (const other of ['mid', 'far', 'near', 'lowPoly'] as const) {
      const found = meshes.get(species, variant, other);
      if (found) return [other, found];
    }
    return undefined;
  };

  function write(batch: Batch, whale: WhaleInstance) {
    const { individual } = whale;
    const species = SPECIES[individual.species];
    const array = batch.buffer.array as Float32Array;
    orientBody(orientation, whale.yaw, whale.pitch, whale.roll);
    const { x, y, z, w } = orientation.quaternion;
    const { position } = whale;
    array.set(
      [
        position.x, position.y, position.z, individual.scale,
        x, y, z, w,
        (whale.swimPhase * species.swim.tempo) % (4 * Math.PI), whale.swimStrength * species.swim.amplitude,
        whale.turnBend, whale.opacity,
        individual.pattern, individual.strength, individual.white, individual.age,
        individual.dorsalHeight, individual.dorsalLean, individual.headScale,
        individual.tusk,
        ...(whale.extra ?? [0, 0, 0, 0]),
      ],
      batch.count * STRIDE,
    );
    batch.count++;
  }

  return {
    object: group,
    dispose() {
      for (const batch of batches.values()) disposeGeometry(batch);
      for (const material of materials.values()) material.dispose();
      group.clear();
      batches.clear();
      materials.clear();
    },
    /** 同じ種、変種、粗さの個体は 1 回の描画にまとめる */
    draw(whales: readonly WhaleInstance[], viewpoint: Vec3) {
      const groups = new Map<string, { data: WhaleMeshData; material: THREE.ShaderMaterial; whales: WhaleInstance[] }>();
      for (const whale of whales) {
        if (whale.opacity <= 0) continue;
        const { species, variant, length } = whale.individual;
        const { x, y, z } = whale.position;
        const distance = Math.hypot(x - viewpoint.x, y - viewpoint.y, z - viewpoint.z);
        const near = whale.lod ?? lodFor(distance, length);
        const lod = style === 'lowPoly' && near !== 'far' ? 'lowPoly' : near;
        const found = meshFor(species, variant, lod);
        if (!found) continue;
        const [actual, { mesh }] = found;
        const key = `${species} ${variant} ${actual}`;
        let entry = groups.get(key);
        if (!entry) {
          const materialKey = `${species} ${variant}`;
          let material = materials.get(materialKey);
          if (!material) materials.set(materialKey, (material = materialFor(lighting, style, species, variant)));
          groups.set(key, (entry = { data: mesh, material, whales: [] }));
        }
        entry.whales.push(whale);
      }
      for (const batch of batches.values()) batch.mesh.visible = false;
      for (const [key, { data, material, whales: list }] of groups) {
        let batch = batches.get(key);
        const capacity = batch ? batch.buffer.array.length / STRIDE : 0;
        if (!batch || capacity < list.length) {
          if (batch) {
            group.remove(batch.mesh);
            disposeGeometry(batch);
          }
          batch = createBatch(data, material, Math.max(list.length, capacity * 2));
          batches.set(key, batch);
        }
        batch.count = 0;
        for (const whale of list) write(batch, whale);
        batch.mesh.geometry.instanceCount = batch.count;
        batch.mesh.visible = true;
        batch.buffer.needsUpdate = true;
      }
    },
  };
}
