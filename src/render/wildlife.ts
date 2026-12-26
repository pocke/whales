import * as THREE from 'three';
import { BIRDS, NEAR, type Wildlife } from '../sim/wildlife';
import { clamp, smoothstep } from '../sim/math';
import { COMMON } from './glsl';
import { shader, type Lighting } from './material';
import { REALISTIC_FISH, REALISTIC_FRAGMENT, realisticBirdGeometry, realisticFishGeometry } from './realisticCreatures';
import { RIFT_CLIP_PARS } from './riftClip';
import { styleDefines, type StyleId } from './style';

const FISH = 170;

const lightingPars = /* glsl */ `
${COMMON}
${RIFT_CLIP_PARS}
in vec3 vWorld, vColor;
in float vGlint, vSharp;
#if STYLE == 3
in float vBird;
#endif
out vec4 outColor;
#if STYLE == 3
${REALISTIC_FRAGMENT}
#endif

void main() {
  #include <logdepthbuf_fragment>
#if STYLE == 3
  vec3 normal = normalize(vNormal);
  vec3 toEye = normalize(cameraPosition - vWorld);
  // 胴は外向きの法線のまま塗る。視線との向きで裏返すと、輪郭に点線が出る。薄いひれだけ裏を返す
  if (vBird < .5 && vPart.x > .5 && !gl_FrontFacing) normal = -normal;
  vec3 color = vBird > .5 ? birdColor(normal) : fishColor(normal, toEye, vColor);
#else
  vec3 normal = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
  vec3 toEye = normalize(cameraPosition - vWorld);
  if (dot(normal, toEye) < 0.) normal = -normal;
  float facing = max(dot(normal, sunDir), 0.);
#if STYLE == 0
  // 影を付けず、塗り絵のように平らに塗る
  vec3 color = vColor * (sunColor * .7 + ambientColor);
#elif STYLE == 1
  vec3 color = vColor * (sunColor * (.25 + .8 * facing) + ambientColor * (.7 + .3 * normal.y));
#else
  float pigment = noise3(vWorld * 1.7);
  // 斜めから見た縁に絵の具が溜まり、面の中は紙の白が透ける
  float edge = 1. - abs(dot(normal, toEye));
  vec3 color = mix(vColor, vec3(.93, .9, .84), smoothstep(.45, .8, pigment) * .35) * (1. - .35 * edge * edge);
  color *= sunColor * (.55 + .3 * facing) + ambientColor;
#endif
  // 鱗が光る瞬間は、体の色より明るい
  color += (sunColor * 1.1 + ambientColor * .6) * vGlint;
#endif
  float kept = riftKept(vWorld);
  if (kept < 0.) discard;
  color += riftGlow(kept);
  // 霞に溶け切ると、遠くの群れの形が分からなくなる
  float sharp = underwaterPixel(vWorld) || hiddenBySurface(vWorld) ? 0. : vSharp * (1. - cameraCloud);
  outColor = vec4(mix(applyFog(color, vWorld), color, sharp), 1.);
}`;

const fragmentShader = /* glsl */ `
#include <logdepthbuf_pars_fragment>
${lightingPars}`;

const vertexHead = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
${COMMON}
out vec3 vWorld, vColor;
out float vGlint, vSharp;
#if STYLE == 3
in vec3 part;
out vec3 vPart;
out vec3 vNormal;
out float vBird;
#endif
`;

const birdVertex = /* glsl */ `
${vertexHead}
uniform float time;
/** xyz: 位置、w: 進む向き */
in vec4 iPlace;
/** 翼の付け根からの遠さ (0〜1) */
in float wing;
in float iPhase, iShow;

void main() {
  vec3 p = position;
  // 羽ばたきと滑空を繰り返す
  float beating = smoothstep(-.3, .3, sin(time * (.55 + .4 * iPhase) + iPhase * 13.));
  float rate = time * (7.5 + 3. * fract(iPhase * 7.)) + iPhase * 6.2832;
  float beat = sin(rate) * beating;
#if STYLE == 3
  // 付け根から打ち下ろし、翼の先ほど遅れてしなる
  float tipBeat = sin(rate - 1.3) * beating;
  p.y += wing * (beat * .55 + .12 * (1. - beating)) + wing * wing * (tipBeat * .75 + .2 * (1. - beating));
  p.y += .05 * beating * sin(rate + 2.);
  float glide = 1. - beating;
  // wing は付け根 (.18) から先までを 2.12 で割った値
  float slope = (beat * .55 + .12 * glide + 2. * wing * (tipBeat * .75 + .2 * glide)) / 2.12 * step(.18, abs(position.z)) * sign(position.z);
  vec3 n = normalize(normal - vec3(0., 0., normal.y * slope));
  vPart = part;
  vBird = 1.;
#else
  p.y += wing * wing * (beat * 1.1 + .25 * (1. - beating));
#endif
  float c = cos(iPlace.w), s = sin(iPlace.w);
#if STYLE == 3
  vNormal = vec3(n.x * c - n.z * s, n.y, n.x * s + n.z * c);
#endif
  vec3 turned = vec3(p.x * c - p.z * s, p.y, p.x * s + p.z * c);
  float far = max(1., distance(iPlace.xyz, cameraPosition) / 260.);
  vec4 world = vec4(iPlace.xyz + turned * min(far, 2.4) * iShow, 1.);
  vWorld = world.xyz;
#if STYLE == 0
  // 白い体に黒い翼の先。遠くでは空に沈まないように暗い色を広げる
  vec3 body = vec3(.98, .97, .93), dark = vec3(.16, .2, .35);
  vColor = wing > .55 ? dark : body;
#elif STYLE == 1
  vec3 body = vec3(.95, .93, .88), dark = vec3(.85, .33, .22);
  vColor = wing > .55 ? dark : body;
#elif STYLE == 2
  vec3 body = vec3(.62, .66, .76), dark = vec3(.17, .2, .34);
  vColor = mix(body, dark, smoothstep(.2, .8, wing));
#else
  // 色は画素ごとに塗る。遠くの鳥は vSharp の分だけ霞を弱める
  vColor = vec3(0.);
#endif
  float away = smoothstep(120., 420., distance(iPlace.xyz, cameraPosition));
#if STYLE != 3
  vColor = mix(vColor, dark, away * .85);
#endif
  vSharp = away * .4;
  vGlint = 0.;
  gl_Position = projectionMatrix * viewMatrix * world;
  #include <logdepthbuf_vertex>
}`;

const fishVertex = /* glsl */ `
${vertexHead}
uniform float time;
/** xyz: 群れの中心、w: 半径 */
uniform vec4 schools[2];
/** x: 向き、y: 輪になる度合い、zw: 進む速さ */
uniform vec4 headings[2];
uniform float shows[2];
/** xyz: クジラの位置、w: 体長。axes はクジラの向き */
uniform vec4 whales[${NEAR}];
uniform vec2 axes[${NEAR}];
in float iFish, iSchool;

/** 番号の魚が時刻 t にいる、群れの中心からの位置 */
vec3 swim(vec4 h, int school, float t) {
  float radius = schools[school].w, heading = headings[school].x;
#if STYLE == 3
  // 小さい魚は、詰めないと群れに見えない
  radius *= mix(.7, .95, headings[school].y);
#endif
  // 球の渦、輪、帯の 3 つの形を順に移る
  float phase = mod(t / 11. + float(school) * 1.4, 3.);
  float step1 = smoothstep(.7, 1., fract(phase));
  int now = int(phase), next = (now + 1) % 3;
  vec3 shapes[3];
  float a = h.x * 6.2832 + t * (.55 + .25 * h.y);
  float spread = .3 + .7 * sqrt(h.z);
  shapes[0] = vec3(cos(a) * spread, (h.w - .5) * .9 * sqrt(1. - spread * spread * .7), sin(a) * spread) * radius;
  shapes[1] = vec3(cos(a) * (1.1 + .25 * h.z), sin(a * 2. + t) * .18 + (h.w - .5) * .25, sin(a) * (1.1 + .25 * h.z)) * radius;
  float along = sin(h.x * 6.2832 + t * .45) * 1.9;
  vec3 ribbon = vec3(along, sin(along * 2.2 - t * 1.4) * .35 + (h.w - .5) * .3, sin(along * 1.3 - t) * .45 + (h.z - .5) * .35) * radius;
  float c = cos(heading), s = sin(heading);
  shapes[2] = vec3(ribbon.x * c - ribbon.z * s, ribbon.y, ribbon.x * s + ribbon.z * c);
  vec3 p = mix(shapes[now], shapes[next], step1);
  // クジラに付いている間は輪になって、体を通り抜けない
  return mix(p, shapes[1], headings[school].y) + .25 * sin(vec3(1.3, 1.7, 1.1) * t + h.wxy * 30.);
}

void main() {
  int school = int(iSchool), fish = int(iFish);
  vec4 h = vec4(hash2(ivec2(fish, school)), hash2(ivec2(fish + 331, school)), hash2(ivec2(fish + 661, school)), hash2(ivec2(fish + 997, school)));
  vec3 here = swim(h, school, time);
  vec3 travel = vec3(headings[school].z, 0., headings[school].w);
  vec3 forward = normalize(swim(h, school, time + .12) - here + travel * .12 + vec3(1e-5, 0., 0.));
  vec3 side = normalize(cross(forward, vec3(0., 1., 0.)) + vec3(0., 0., 1e-4));
  vec3 up = cross(side, forward);
  vec3 center = schools[school].xyz + here;
  // 体の軸から外へ押し出す。通り過ぎると元の形へ集まり直す
  for (int i = 0; i < ${NEAR}; i++) {
    float size = whales[i].w;
    if (size <= 0.) continue;
    vec3 axis = vec3(axes[i].x, 0., axes[i].y);
    vec3 off = center - whales[i].xyz;
    off -= axis * clamp(dot(off, axis), -size * .5, size * .5);
    float gap = length(off), room = size * .3 + 2.5;
    center += off / max(gap, 1e-3) * room * exp(-gap * gap / (room * room));
  }
  vec3 p = position;
#if STYLE == 3
  float wave = time * (13. + 4. * h.y) + h.y * 6.2832 + p.x * 6.;
  float reach = .5 - p.x;
  p.z += sin(wave) * .11 * reach * reach;
  float slope = .11 * (6. * cos(wave) * reach * reach - 2. * sin(wave) * reach);
  vec3 n = normalize(normal - vec3(normal.z * slope, 0., 0.));
  // 光る帯が通る間は体を傾けて、脇腹の銀色を返す
  float roll = sin(time * 1.7 + h.x * 40.) * .3 + pow(max(sin(dot(here, vec3(.33, .21, .27)) - time * 2.4), 0.), 6.) * .9;
  n.yz = mat2(cos(roll), sin(roll), -sin(roll), cos(roll)) * n.yz;
  p.yz = mat2(cos(roll), sin(roll), -sin(roll), cos(roll)) * p.yz;
  vNormal = forward * n.x + up * n.y + side * n.z;
  vPart = part;
  vBird = 0.;
  float far = clamp(distance(center, cameraPosition) / 70., 1., 1.8);
  float size = (.32 + .28 * h.w) * far * smoothstep(3., 9., distance(center, cameraPosition)) * shows[school];
#else
  // 尾を振る
  p.z += sin(time * 11. + h.y * 6.2832 + p.x * 4.) * .14 * max(-p.x, 0.);
  float far = clamp(distance(center, cameraPosition) / 90., 1., 2.6);
  // カメラの目の前を通る魚は、大きな白い面になるので縮める
  float size = (.8 + .5 * h.w) * far * smoothstep(3., 12., distance(center, cameraPosition)) * shows[school];
#endif
  vec4 world = vec4(center + (forward * p.x + up * p.y + side * p.z) * size, 1.);
  vWorld = world.xyz;
  bool above = position.y > .02, warm = school == 1;
#if STYLE == 0
  vColor = warm ? (above ? vec3(1., .42, .25) : vec3(1., .82, .35)) : (above ? vec3(.1, .45, .8) : vec3(.55, .9, .9));
  if (position.x < -.3) vColor = warm ? vec3(1., .65, .7) : vec3(.15, .25, .6);
#elif STYLE == 1
  vColor = warm ? (above ? vec3(.9, .3, .35) : vec3(.98, .7, .4)) : (above ? vec3(.08, .5, .5) : vec3(.5, .85, .7));
#elif STYLE == 2
  vColor = warm ? (above ? vec3(.72, .34, .32) : vec3(.9, .66, .42)) : (above ? vec3(.2, .34, .58) : vec3(.48, .68, .72));
#else
  vColor = warm ? vec3(.05, .17, .11) : vec3(.025, .13, .19);
#endif
  // 光る帯が群れを横切る
  vSharp = 0.;
  vGlint = pow(max(sin(dot(here, vec3(.33, .21, .27)) - time * 2.4 + h.x * .9), 0.), 24.);
  gl_Position = projectionMatrix * viewMatrix * world;
  #include <logdepthbuf_vertex>
}`;

/** 翼の付け根からの遠さ (0〜1) */
function wingOf(geometry: THREE.BufferGeometry) {
  const position = geometry.getAttribute('position');
  const span = Float32Array.from({ length: position.count }, (_, i) => Math.max(0, (Math.abs(position.getZ(i)) - 0.18) / 2.12));
  return new THREE.BufferAttribute(span, 1);
}

/** +x が前。胴は 2 枚の菱形、翼は左右の三角形 2 枚ずつ */
function birdGeometry() {
  const nose = [0.9, 0, 0];
  const tail = [-0.9, 0.02, 0];
  const back = [0, 0.2, 0];
  const belly = [0, -0.2, 0];
  const left = [0, 0, -0.18];
  const right = [0, 0, 0.18];
  const triangles = [
    [nose, back, left],
    [nose, right, back],
    [nose, left, belly],
    [nose, belly, right],
    [tail, left, back],
    [tail, back, right],
    [tail, belly, left],
    [tail, right, belly],
  ];
  const wings = [-1, 1].flatMap((side) => {
    const front = [0.35, 0.02, side * 0.15];
    const rear = [-0.25, 0.02, side * 0.15];
    const elbow = [0.25, 0.03, side * 1.2];
    const trailing = [-0.2, 0.03, side * 1.1];
    const tip = [-0.45, 0.03, side * 2.3];
    return [
      [front, elbow, rear],
      [rear, elbow, trailing],
      [elbow, tip, trailing],
    ];
  });
  const vertices = [...triangles, ...wings].flat();
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices.flat(), 3));
  return geometry;
}

/** +x が前。紡錘形の胴と、二又の尾びれ */
function fishGeometry() {
  const nose = [0.5, 0, 0];
  const root = [-0.3, 0, 0];
  const ring = [
    [0.1, 0.17, 0],
    [0.1, 0, 0.08],
    [0.1, -0.15, 0],
    [0.1, 0, -0.08],
  ];
  const body = ring.flatMap((a, i) => {
    const b = ring[(i + 1) % 4];
    return [
      [nose, a, b],
      [root, b, a],
    ];
  });
  const fin = [
    [root, [-0.55, 0.2, 0], [-0.42, 0, 0]],
    [root, [-0.42, 0, 0], [-0.55, -0.2, 0]],
  ];
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([...body, ...fin].flat(2), 3));
  return geometry;
}

export function createWildlifeView(lighting: Lighting, style: StyleId, wildlife: Wildlife) {
  const material = (vertexShader: string, uniforms: Record<string, THREE.IUniform>) =>
    shader({
      defines: styleDefines(style),
      uniforms: { ...lighting, ...uniforms },
      vertexShader,
      fragmentShader,
      side: THREE.DoubleSide,
    });

  const realistic = style === 'realistic';
  const perSchool = realistic ? REALISTIC_FISH : FISH;
  const count = wildlife.flocks.length * BIRDS;
  const birds = realistic ? realisticBirdGeometry() : birdGeometry();
  const places = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(THREE.DynamicDrawUsage);
  birds.setAttribute('iPlace', places);
  birds.setAttribute('wing', wingOf(birds));
  birds.setAttribute('iPhase', new THREE.InstancedBufferAttribute(Float32Array.from({ length: count }, (_, i) => (i * 0.618) % 1), 1));
  const shows = new THREE.InstancedBufferAttribute(new Float32Array(count), 1).setUsage(THREE.DynamicDrawUsage);
  birds.setAttribute('iShow', shows);
  birds.instanceCount = count;
  const birdTime = { value: 0 };
  const birdMesh = new THREE.Mesh(birds, material(birdVertex, { time: birdTime }));

  const fish = realistic ? realisticFishGeometry() : fishGeometry();
  const total = wildlife.schools.length * perSchool;
  const schoolCount = wildlife.schools.length;
  fish.setAttribute('iFish', new THREE.InstancedBufferAttribute(Float32Array.from({ length: total }, (_, i) => Math.floor(i / schoolCount)), 1));
  fish.setAttribute('iSchool', new THREE.InstancedBufferAttribute(Float32Array.from({ length: total }, (_, i) => i % schoolCount), 1));
  fish.instanceCount = total;
  const fishUniforms = {
    time: { value: 0 },
    schools: { value: wildlife.schools.map(() => new THREE.Vector4()) },
    headings: { value: wildlife.schools.map(() => new THREE.Vector4()) },
    shows: { value: wildlife.schools.map(() => 0) },
    whales: { value: Array.from({ length: NEAR }, () => new THREE.Vector4()) },
    axes: { value: Array.from({ length: NEAR }, () => new THREE.Vector2()) },
  };
  const fishMesh = new THREE.Mesh(fish, material(fishVertex, fishUniforms));

  const object = new THREE.Group().add(birdMesh, fishMesh);
  for (const mesh of [birdMesh, fishMesh]) mesh.frustumCulled = false;

  return {
    object,
    warmUpTargets: () =>
      [birdMesh, fishMesh].map((mesh) => {
        const sample = mesh.geometry.clone();
        sample.instanceCount = 1;
        const target = new THREE.Mesh(sample, mesh.material);
        target.frustumCulled = false;
        return target;
      }),
    /** eye は origin からの相対座標 */
    draw(origin: { x: number; z: number }, time: number, eye: { x: number; y: number; z: number }) {
      // 写実の魚は頂点が多く、どの群れも遠いときは 1 匹が数画素なので、数を間引く
      const nearest = Math.min(...wildlife.schools.map((s) => Math.hypot(s.x - origin.x - eye.x, s.y - eye.y, s.z - origin.z - eye.z)));
      fish.instanceCount = realistic ? Math.round(total * clamp(1 - (nearest - 60) / 200, 0.35, 1)) : total;
      // 世界を置くまでは原点に重なっているので描かない
      object.visible = wildlife.placed;
      birdTime.value = fishUniforms.time.value = time;
      let at = 0;
      for (const flock of wildlife.flocks) {
        for (const bird of flock.birds) {
          shows.setX(at, smoothstep(flock.age / 4));
          places.setXYZW(at++, bird.x - origin.x, bird.y, bird.z - origin.z, flock.yaw);
        }
      }
      places.needsUpdate = shows.needsUpdate = true;
      wildlife.schools.forEach((school, i) => {
        fishUniforms.schools.value[i].set(school.x - origin.x, school.y, school.z - origin.z, school.radius);
        fishUniforms.headings.value[i].set(school.yaw, school.ring, school.vx, school.vz);
        fishUniforms.shows.value[i] = smoothstep(school.age / 4);
      });
      fishUniforms.whales.value.forEach((place, i) => {
        const whale = wildlife.near[i];
        if (!whale) return void place.set(0, 0, 0, 0);
        place.set(whale.x - origin.x, whale.y, whale.z - origin.z, whale.length);
        fishUniforms.axes.value[i].set(Math.cos(whale.yaw ?? 0), Math.sin(whale.yaw ?? 0));
      });
    },
  };
}
