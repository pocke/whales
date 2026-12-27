import * as THREE from 'three';
import { bodyPitch, forwardVector, swimStrength, type Vec3, type WhaleState } from '../sim/flight';
import type { Npc } from '../sim/herd';
import { TAIL_LAG } from '../sim/kick';
import { clamp } from '../sim/math';
import { memberStrength, type SwapMember } from '../sim/swap';
import { HEAD_SWELL } from '../whale/headSwell';
import { HEAD_PIVOT, type Individual } from '../whale/individual';
import type { Lod, WhaleMeshData } from '../whale/buildMesh';
import type { WhaleMeshes } from '../whale/loadMesh';
import { bladeFrame, type FinKind } from '../whale/shape';
import { mouthGlsl, PALETTES, skinGlsl, type Palette, type Rgb } from '../whale/skin';
import { shapeOf, SPECIES, SPECIES_IDS, type SpeciesId } from '../whale/species';
import { tuskAxis } from '../whale/tusk';
import { COMMON } from './glsl';
import { shader, type Lighting } from './material';
import { LATTICE_NOISE, noiseLattice } from './noiseLattice';
import { orientBody } from './orientation';
import { RIFT_CLIP_PARS } from './riftClip';
import { SEE_THROUGH } from './seeThrough';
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
  /** [口の開き, 牙の光, 目を閉じる, 尾を打つ時の体の動きの強さ] */
  extra?: [number, number, number, number];
}

/** 尾の振れ幅に対する、頭が逆へ揺れる幅 */
const HEAD_COUNTER = 0.22;

const turnBendOf = (yawRate: number) => clamp(yawRate, -0.6, 0.6) * 0.7;

export const createInstance = (individual: Individual): WhaleInstance => ({
  individual,
  position: { x: 0, y: 0, z: 0 },
  yaw: 0,
  pitch: 0,
  roll: 0,
  swimPhase: 0,
  swimStrength: 1,
  turnBend: 0,
  opacity: 1,
});

/** 毎フレーム呼ぶので、createInstance で作った 1 つを書き換える */
export function writePlayer(out: WhaleInstance, whale: WhaleState): WhaleInstance {
  out.position = whale.position;
  out.yaw = whale.yaw;
  out.pitch = bodyPitch(whale);
  out.roll = whale.roll;
  out.swimPhase = whale.swimPhase;
  out.swimStrength = swimStrength(whale);
  (out.extra ??= [0, 0, 0, 0])[3] = whale.kick.brace;
  out.turnBend = turnBendOf(whale.yawRate);
  out.lod = 'near';
  return out;
}

/** 選択画面で入れ替わる 1 頭。whale は定位置に止めて見せているクジラ */
export function writeSwimmer(out: WhaleInstance, member: SwapMember, whale: WhaleState): WhaleInstance {
  const pitch = bodyPitch(whale);
  const forward = forwardVector(whale.yaw, pitch);
  const { x, y, z } = whale.position;
  const { offset, lift } = member;
  out.individual = member.individual;
  out.position = { x: x + forward.x * offset, y: y + forward.y * offset + lift, z: z + forward.z * offset };
  out.yaw = whale.yaw;
  out.pitch = pitch + member.pitch;
  out.swimPhase = member.swimPhase;
  out.swimStrength = memberStrength(member, whale.speed);
  out.opacity = member.opacity;
  (out.extra ??= [0, 0, 0, 0])[3] = member.kick.brace;
  out.lod = 'near';
  return out;
}

export function writeNpc(out: WhaleInstance, npc: Npc, origin: { x: number; z: number }): WhaleInstance {
  out.individual = npc.individual;
  out.position.x = npc.position.x - origin.x;
  out.position.y = npc.position.y;
  out.position.z = npc.position.z - origin.z;
  out.yaw = npc.yaw;
  out.pitch = npc.pitch;
  out.roll = npc.roll;
  out.swimPhase = npc.swimPhase;
  out.swimStrength = npc.swimStrength;
  out.turnBend = turnBendOf(npc.yawRate);
  out.opacity = npc.opacity;
  return out;
}

const LODS = ['near', 'mid', 'far', 'lowPoly'] as const;
/** 粗さを切り替える距離 (体長の何倍か)。前の粗さからは 1 割の余裕を超えるまで変えない */
const LOD_LIMITS = [10, 40];
const HYSTERESIS = 1.1;

export function lodFor(distance: number, length: number, previous?: Lod): 'near' | 'mid' | 'far' {
  const was = previous ? LODS.indexOf(previous) : -1;
  for (let level = 0; level < LOD_LIMITS.length; level++) {
    const margin = was >= 0 && was <= level ? HYSTERESIS : 1;
    if (distance < LOD_LIMITS[level] * length * margin) return level === 0 ? 'near' : 'mid';
  }
  return 'far';
}

const vertexShader = (species: SpeciesId) => /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
uniform float bodyLength;
uniform vec4 parts; // 背びれの付け根の高さと長さ、胸びれの付け根の z と長さ
uniform vec3 tuskRoot, tuskAxis;
in vec4 fin;
in vec4 iPlace, iQuat, iSwim, iTraits, iShape;
// [口の開き, 牙の光, 目を閉じる, 尾を打つ時の体の動きの強さ]
in vec4 iExtra;
#if STYLE == 1
in float paint;
flat out vec2 vPaint; // [塗り分け, 面ごとの明るさのゆらぎ]
#endif
flat out vec4 vExtra;
out vec3 vObject, vObjectNormal, vNormal, vWorld;
out vec4 vFin;
flat out vec4 vTraits;
flat out float vOpacity;
out float vFinEdge;

${mouthGlsl(species)}
vec3 turn(vec4 r, vec3 v) { return v + 2. * cross(r.xyz, cross(r.xyz, v) + r.w * v); }

void main() {
  vec3 p = position, n = normal;
  float L = bodyLength;
  vec4 f = fin;
  float flipperOut = clamp((abs(p.z) - parts.z) / parts.w, 0., 1.);
  float dorsalUp = clamp((p.y - parts.x) / parts.y, 0., 1.3);
  vFinEdge = max(max(f.x * flipperOut, f.y * clamp(abs(p.z) / (.13 * L), 0., 1.)), f.z * dorsalUp);

  if (f.w > .5) p += tuskAxis * dot(p - tuskRoot, tuskAxis) * (iShape.w - 1.);
  float pivot = ${HEAD_PIVOT} * L;
  if (p.x > pivot) {
    p.yz *= mix(1., iShape.z, smoothstep(pivot, pivot + .12 * L, p.x));
    p.x = pivot + (p.x - pivot) * iShape.z;
  }
  float rise = dorsalUp * parts.y * f.z;
  p.y += rise * (iShape.x - 1.);
  p.x -= rise * dorsalUp * iShape.y;

#if SPECIES == 0
  if (iExtra.x > 0.) {
    float s = .5 - p.x / L, y = p.y / L;
    float lip = mouthAt(s, y).y;
    // 下あごは口の角を軸に下がり、のどは下と横へ膨らむ
    float jaw = (1. - smoothstep(lip - .004, lip + .004, y)) * (1. - smoothstep(.2, .25, s));
    float a = -.6 * iExtra.x * jaw;
    vec2 hinge = vec2(.5 - MOUTH[4].x, MOUTH[4].y) * L;
    vec2 d = p.xy - hinge;
    p.xy = hinge + vec2(cos(a) * d.x - sin(a) * d.y, sin(a) * d.x + cos(a) * d.y);
    float pouch = iExtra.x * smoothstep(.08, .24, s) * (1. - smoothstep(.3, .56, s)) * (1. - smoothstep(lip - .045, lip, y));
    p.y -= pouch * L * .07;
    p.z *= 1. + pouch * .75;
  }
#endif
#if STYLE == 0
  // 口の開き方は元の形で判定するので、頭を大きくするのはその後にする
  p.yz *= 1. + ${HEAD_SWELL.amount} * smoothstep(${HEAD_SWELL.rise[0]} * L, ${HEAD_SWELL.rise[1]} * L, p.x)
    * (1. - ${HEAD_SWELL.ease} * smoothstep(${HEAD_SWELL.tip[0]} * L, ${HEAD_SWELL.tip[1]} * L, p.x));
#endif
  vExtra = iExtra;
#if STYLE == 1
  // flat の値は三角形の最後の頂点のもので、頂点は面ごとに持つので、面ごとに違う値になる
  vPaint = vec2(paint, fract(float(gl_VertexID) * .2139));
#endif

  float phase = iSwim.x, kick = iExtra.w;
  // 尾を打つ間は胸びれを後ろへ畳んで、羽ばたきも止める
  float tuck = f.x * flipperOut * parts.w * kick;
  p.y += f.x * flipperOut * parts.w * (.19 * sin(phase * .5 + .6) * (1. - .85 * kick) + .05);
  p.x -= tuck * .45;
  p.z -= sign(p.z) * tuck * .35;

  // しなりと旋回の曲げ。法線はせん断の逆転置で合わせる
  float u = p.x / L;
  float start = .21 + .13 * kick, span = start + .5;
  float k = clamp((start - u) / span, 0., 1.);
  float a = iSwim.y * L / 14.;
  float wave = phase + u * 3.9;
  float slope = (k > 0. && k < 1. ? -2. * a * k / (span * L) * sin(wave) : 0.) + a * k * k * 3.9 / L * cos(wave);
  p.y += a * k * k * sin(wave);
  // 頭は尾の反動で逆へ小さく揺れる
  float nod = max((u + .05) / .55, 0.);
  float counter = -kick * a * ${HEAD_COUNTER.toFixed(2)} * sin(phase - ${TAIL_LAG.toFixed(2)});
  // 体の先 (u = .5) より前に伸びる牙は、先の傾きのまま直線で延ばす。上下に移るだけだと根元で折れて見える
  p.y += counter * (nod < 1. ? nod * nod : 2. * nod - 1.);
  slope += counter * 2. * min(nod, 1.) / (.55 * L);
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
${LATTICE_NOISE}
${RIFT_CLIP_PARS}
${skinGlsl(species)}
uniform float bodyLength, eyeRadius;
uniform vec3 backColor, bellyColor, midColor, scarColor;
uniform vec4 wetBody[2];
uniform vec2 wetAmount;
in vec3 vObject, vObjectNormal, vNormal, vWorld;
in vec4 vFin;
flat in vec4 vTraits;
flat in float vOpacity;
flat in vec4 vExtra;
in float vFinEdge;
#if STYLE == 1
flat in vec2 vPaint;
#endif
out vec4 outColor;

${SEE_THROUGH}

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
#if STYLE != 1
  Skin k = skin(q, vObjectNormal, vFin, vFinEdge, vTraits, px, soft);
#endif

#if STYLE == 3
  k.bump += (noise3(q * 190.) - .5) * .0005 * (1. - faded(px, 280.));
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

#if STYLE == 1
  // 塗り分けは面の単位で、メッシュが持っている
  int part = int(vPaint.x + .5);
  vec3 color = part == 1 ? bellyColor : part == 2 ? midColor : part == 3 ? scarColor : part == 4 ? mix(vec3(.004), backColor, vExtra.z) : backColor;
  color *= .9 + .2 * vPaint.y;
  // 子どもは淡い色にする
  color = mix(color, midColor, step(vTraits.w, -.5) * .4);
  // 月夜は陸に沈まないように、体を明るくする
  color = mix(color, color * 2.2 + .03, smoothstep(1.5, 2.5, sunColor.b / max(sunColor.r, 1e-4)));
#else
  vec3 color = mix(backColor, bellyColor, clamp(k.light, 0., 1.));
  color = mix(color, midColor, clamp(k.mid, 0., 1.));
  color = mix(color, scarColor, clamp(k.scar, 0., 1.));
#endif
#if STYLE == 3
  color *= .8 + .4 * latticeNoise(q * 46. + vTraits.x * 37.);
  color *= 1. - .5 * clamp(k.line, 0., .8);
#elif STYLE != 1
  color *= .93 + .14 * latticeNoise(q * 17. + vTraits.x * 37.);
  color *= 1. - .6 * clamp(k.line, 0., .8);
#endif

#if STYLE == 1
  float eye = 0., glint = 0.;
#else
  float calf = step(vTraits.w, -.5);
#if SPECIES == 3
  // シャチの子の白い所は、橙がかった色をしている
  color *= mix(vec3(1.), vec3(1., .74, .46), calf * clamp(k.light, 0., 1.));
#elif SPECIES == 4
  color = mix(color, midColor * vec3(.82, .9, 1.05), calf * .5);
#else
  color = mix(color, midColor, calf * .4 * (1. - clamp(k.light, 0., 1.)));
#endif

  vec2 at = vec2(.5 - q.x, q.y) - EYE;
  float onSide = step(.02, abs(q.z)) * (1. - step(.3, vFin.x));
  // 閉じた目は、細い線になる
  float d = length(at * vec2(.85, 1. / (1. - .85 * vExtra.z)));
  float aa = max(px * .7, eyeRadius * .08);
  float eye = onSide * (1. - smoothstep(eyeRadius - aa, eyeRadius + aa, d));
#if STYLE != 3
  float ring = onSide * (1. - smoothstep(eyeRadius * 1.55 - aa, eyeRadius * 1.55 + aa, d));
  color = mix(color, mix(color, vec3(.72), .65), ring);
#endif
#if STYLE == 0
  float white = onSide * (1. - smoothstep(eyeRadius * 1.45 - aa, eyeRadius * 1.45 + aa, d)) * (1. - vExtra.z);
  color = mix(color, vec3(.9, .86, .76), white);
  float cheek = onSide * (1. - smoothstep(.55, 1., length((at + eyeRadius * vec2(-.4, 2.4)) / (eyeRadius * vec2(2., 1.1)))));
  color = mix(color, vec3(.85, .24, .22), cheek * .75);
#endif
  color = mix(color, vec3(.008), eye);
  float shine = eyeRadius * (STYLE == 0 ? .42 : .3);
  float glint = (1. - vExtra.z) * onSide * (1. - smoothstep(shine - aa, shine + aa, length(at + vec2(eyeRadius * .3, -eyeRadius * .35))));
  if (vFin.w > .5) color = scarColor * (.82 + .18 * latticeNoise(q * vec3(40., 200., 200.)));
#endif

  float lit = 1. - cloudShadow(vWorld);
  vec3 sun = sunColor * lit;
  float l = dot(N, sunDir);
  float up = N.y * .5 + .5;
#if STYLE == 0
  float toon = smoothstep(.08, .14, l + (latticeNoise(q * 30.) - .5) * .07);
  color *= mix(ambientColor * vec3(.95, .92, 1.3) + sunColor * .12, ambientColor * .9 + sunColor * .8, toon);
  float rim = pow(clamp(1. - dot(N, V), 0., 1.), 3.);
  color += skyColor(vec3(0., .3, .95)) * smoothstep(.35, .42, rim) * .22;
#elif STYLE == 1
  color *= sun * max(l, 0.) * .85 + ambientColor * mix(.75, 1.05, up);
#elif STYLE == 2
  // 藍を 3 段に塗り重ねる。境目と色味は体に貼り付いたノイズで揺らし、腹は紙の白を残す
  float blot = latticeNoise(q * 7. + vTraits.x * 37.), fleck = latticeNoise(q * 19. + 5.);
  float washed = l + (blot - .5) * .9 + (fleck - .5) * .3;
  float tone = smoothstep(-.12, -.06, washed) * .45 + smoothstep(.42, .7, washed) * .55;
  vec3 tint = mix(vec3(.72, .9, 1.3), vec3(1.25, .82, 1.1), smoothstep(.35, .65, latticeNoise(q * 4. + 11.)));
  float bare = clamp(k.light, 0., 1.);
  color *= mix(tint, vec3(1.), bare);
  color *= sun * (tone * .95 + bare * .25) + ambientColor * mix(.5 + bare * .5, .9 + bare * .3, up);
#else
  float occlusion = mix(.55, 1., smoothstep(-1., .4, N.y));
  float airborne = smoothstep(-.5, .5, vWorld.y - waterLevel);
  // 空を泳ぐ体は、下を向いた面に海からの照り返しを受ける
  vec3 sea = waterMid * waterLight() * 1.6 + ambientColor * .12;
  // そのまま掛けると白い腹が水色に染まるので、照り返しの色は灰色へ寄せる
  vec3 bounce = mix(vec3(dot(sea, vec3(.3, .55, .15))), sea, .15);
  float wet = max(
    wetAmount.x * (1. - smoothstep(.45, .6, distance(vWorld, wetBody[0].xyz) / max(wetBody[0].w, 1.))),
    wetAmount.y * (1. - smoothstep(.45, .6, distance(vWorld, wetBody[1].xyz) / max(wetBody[1].w, 1.))));
  // 濡れた肌は地の色が少し沈んで、照り返しが際立つ
  color *= 1. - .18 * wet;
  vec3 albedo = color;
  color *= sun * max(l, 0.) + ambientColor * mix(.35, 1., up) + bounce * (1. - up) * 1.5 * occlusion * airborne;
  // 胸びれと尾びれの先の薄い所は、向こう側の光が透ける
  float thin = max(vFin.x, vFin.y) * smoothstep(.25, 1., vFinEdge);
  color += (albedo * .8 + vec3(.05, .025, .012)) * sun * thin * pow(max(dot(-V, sunDir), 0.), 3.) * airborne;
  // 肌の細かな凹凸で照り返しを粒に割る。遠くではならす
  float grainy = 1. - faded(px, 450.);
  vec3 H = normalize(V + sunDir);
  float fresnel = .03 + .75 * pow(clamp(1. - dot(N, V), 0., 1.), 4.);
  vec3 R = reflect(-V, N);
  vec3 sky = skyColor(normalize(vec3(R.x, abs(R.y) + .02, R.z)));
  vec3 around = mix(sea + skyColor(normalize(vec3(R.x, .05, R.z))) * .25, sky, smoothstep(-.2, .15, R.y));
  // 水中では空の代わりに、周りの水の色を映す
  color += mix(waterColor(R), around, airborne) * fresnel * .65 * occlusion;
  // 法線を揺らす代わりに内積を揺らす。ノイズを 3 回引かずに 1 回で済む
  float nh = max(dot(N, H), 0.);
  if (grainy > 0.) nh = clamp(nh + (latticeNoise(q * 310.) - .5) * .22 * grainy * sqrt(max(1. - nh * nh, 0.)), 0., 1.);
  color += sun * step(0., l) * (pow(nh, 30.) * .05 + pow(nh, 100.) * .13) * mix(.45, 1., airborne);
  if (wet > 0.) {
    // 表面を覆う水の膜は空をよく映し、背から脇へ筋になって流れる
    // 筋が等間隔の縞に見えないように、水平に揺らす
    float sway = latticeNoise(q * 28.) * 5.;
    float rill = smoothstep(.55, .85, latticeNoise(vec3(q.x * 70. + sway, q.y * 9. + waterTime * 1.7, q.z * 70. + sway)));
    float film = wet * (.9 + .7 * rill);
    // 水の膜の表面はなめらかなので、肌の粒で乱さない法線を使う
    float flatNh = max(dot(N, H), 0.);
    color += around * fresnel * .7 * film * occlusion
      + sun * step(0., l) * (pow(flatNh, 320.) * 1.6 + pow(flatNh, 40.) * rill * .18) * wet;
  }
#endif
  color = mix(color, sun * .4 + ambientColor * .5, eye * glint);
#if SPECIES == 0
  if (vExtra.x > 0.) {
    // 開いた口の中は暗く、ひげ板の筋が並ぶ
    float s = .5 - q.x;
    float lip = mouthAt(s, q.y).y;
    float inside = (1. - smoothstep(.004, .007, abs(q.y - lip))) * (1. - smoothstep(.22, .235, s)) * smoothstep(0., .15, vExtra.x);
#if STYLE == 1
    // 面の粗い画風に筋を描くと、面の境でのこぎりの歯のように見える
    vec3 baleen = vec3(.12, .08, .07);
#else
    vec3 baleen = mix(vec3(.05, .02, .025), vec3(.3, .24, .2), step(.5, fract(s * 150.)));
#endif
    color = mix(color, baleen * (sun * .6 + ambientColor), inside);
  }
#endif
  color += ECHO_COLOR * echoBand(vWorld) * (.4 + 2.4 * pow(clamp(1. - dot(N, V), 0., 1.), 2.));
  color = mix(color, vec3(.3, .9, 1.) * 1.8, vExtra.y * step(.5, vFin.w));
  if (vWorld.y < 0.) {
    float net = caustic(vWorld) * lit * clamp(N.y, 0., 1.);
    color *= 1. + net * 1.6;
#if STYLE == 3
    // 暗い肌は掛け算だけだと網模様が見えないので、光を足す
    color += sunColor * vec3(.3, .75, 1.) * net * .09;
#endif
  }
  float kept = riftKept(vWorld);
  vec3 shown = seeThroughSurface(vWorld, color);
  outColor = vec4(applyFog(color, shown) + riftGlow(kept), 1);
  // 微分は discard の後だと値が定まらないので、最後に捨てる
  if (kept < 0.) discard;
  if (vOpacity < 1. && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) >= vOpacity) discard;
}`;

const linear = (c: Rgb): Rgb => c.map((v) => v ** 2.2) as Rgb;

/** 画風ごとの色。ローポリは絵本の色を白へ寄せる。水彩は背を藍へ、腹と傷を紙の色へ寄せる */
export function paletteFor(species: SpeciesId, style: StyleId): Palette {
  const { painted, realistic } = PALETTES[species];
  if (style === 'realistic') return realistic;
  const paper: Rgb = [0.94, 0.91, 0.87];
  if (style === 'watercolor') {
    const indigo: Rgb = [0.07, 0.14, 0.36];
    const tinted = (c: Rgb, amount: number) => linear(c.map((v, i) => v + (indigo[i]! - v) * amount) as Rgb);
    const bare = (c: Rgb) => linear(c.map((v, i) => v + (paper[i]! - v) * 0.5) as Rgb);
    return { back: tinted(painted.back, 0.6), belly: bare(painted.belly), mid: tinted(painted.mid, 0.4), scar: bare(painted.scar) };
  }
  const toPaper = style === 'lowPoly' ? 0.08 : 0;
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
      noiseLattice: { value: noiseLattice() },
      bodyLength: { value: L },
      eyeRadius: { value: EYE_RADIUS[species] * (style === 'realistic' ? 0.65 : style === 'pictureBook' ? 1.5 : 1) },
      parts: { value: new THREE.Vector4(dorsal.origin[1], dorsal.length, Math.abs(flipper.origin[2]), flipper.length) },
      tuskRoot: { value: new THREE.Vector3(...tusk.origin) },
      tuskAxis: { value: new THREE.Vector3(...tusk.axis) },
      backColor: color(palette.back),
      bellyColor: color(palette.belly),
      midColor: color(palette.mid),
      scarColor: color(palette.scar),
    },
    vertexShader: vertexShader(species),
    fragmentShader: fragmentShader(species),
  });
}

const ATTRIBUTES = ['iPlace', 'iQuat', 'iSwim', 'iTraits', 'iShape', 'iExtra'] as const;
const STRIDE = ATTRIBUTES.length * 4;

type Shared = Record<'position' | 'normal' | 'fin' | 'index', THREE.BufferAttribute> & { paint?: THREE.BufferAttribute };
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
      ...(data.paint && { paint: new THREE.BufferAttribute(data.paint, 1) }),
    };
    sharedAttributes.set(data, shared);
  }
  return shared;
}

interface Batch {
  mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  buffer: THREE.InstancedInterleavedBuffer;
  capacity: number;
}

/** 同じ種、変種、粗さの個体をまとめる単位 */
interface Bucket {
  species: SpeciesId;
  variant: string;
  lod: Lod;
  material: number;
  data?: WhaleMeshData;
  requested: boolean;
  batch?: Batch;
  list: WhaleInstance[];
  count: number;
}

export function createWhaleView(lighting: Lighting, style: StyleId, meshes: WhaleMeshes) {
  const group = new THREE.Group();
  const variants = SPECIES_IDS.flatMap((species) => SPECIES[species].variants.map((v) => ({ species, variant: v.id })));
  const materials: (THREE.ShaderMaterial | undefined)[] = variants.map(() => undefined);
  const buckets: Bucket[] = variants.flatMap(({ species, variant }, material) =>
    LODS.map((lod) => ({ species, variant, lod, material, requested: false, list: [], count: 0 })),
  );
  const orientation = new THREE.Object3D();
  const frustum = new THREE.Frustum();
  const projection = new THREE.Matrix4();
  const sphere = new THREE.Sphere();
  const drawnLod = new WeakMap<Individual, Lod>();
  /** シェーダーの用意が終わっていないので描かない種 */
  let held: ReadonlySet<SpeciesId> = new Set();

  const materialAt = (index: number) =>
    (materials[index] ??= materialFor(lighting, style, variants[index].species, variants[index].variant));

  const createBatch = (data: WhaleMeshData, material: THREE.ShaderMaterial, capacity: number): Batch => {
    const geometry = new THREE.InstancedBufferGeometry();
    const { index, ...vertex } = attributesOf(data);
    for (const [name, attribute] of Object.entries(vertex)) geometry.setAttribute(name, attribute);
    geometry.setIndex(index);
    const buffer = new THREE.InstancedInterleavedBuffer(new Float32Array(capacity * STRIDE), STRIDE);
    buffer.setUsage(THREE.DynamicDrawUsage);
    ATTRIBUTES.forEach((name, i) => geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(buffer, 4, i * 4)));
    const mesh = new THREE.Mesh(geometry, material);
    // 1 頭ごとに draw で調べるので、まとめた単位では省かない
    mesh.frustumCulled = false;
    // 海面 (sea.ts の renderOrder) より先に描いて、体の向こうに隠れる海の画素の計算を深度テストで省く
    mesh.renderOrder = -0.6;
    group.add(mesh);
    return { mesh, buffer, capacity };
  };

  const disposeGeometry = ({ mesh }: Batch) => {
    // geometry の dispose は全属性の GL バッファを消すので、共有している属性は先に外す
    for (const name of ['position', 'normal', 'fin', 'paint']) mesh.geometry.deleteAttribute(name);
    mesh.geometry.setIndex(null);
    mesh.geometry.dispose();
  };

  const loadedData = (bucket: Bucket) =>
    (bucket.data ??= meshes.get(bucket.species, bucket.variant, bucket.lod)?.mesh);

  const request = (bucket: Bucket) => {
    if (loadedData(bucket) || bucket.requested) return;
    bucket.requested = true;
    meshes.load(bucket.species, bucket.variant, bucket.lod).catch((error: unknown) => console.error(error));
  };

  // 目当ての粗さがまだ無ければ生成を頼み、できている中で近いもので描く
  const resolve = (first: number, lod: number): Bucket | undefined => {
    const wanted = buckets[first + lod];
    request(wanted);
    if (loadedData(wanted)) return wanted;
    for (const other of [1, 2, 0, 3]) {
      if (loadedData(buckets[first + other])) return buckets[first + other];
    }
    return undefined;
  };

  function write(array: Float32Array, at: number, whale: WhaleInstance) {
    const { individual, position, extra } = whale;
    const species = SPECIES[individual.species];
    orientBody(orientation, whale.yaw, whale.pitch, whale.roll);
    const q = orientation.quaternion;
    array[at] = position.x;
    array[at + 1] = position.y;
    array[at + 2] = position.z;
    array[at + 3] = individual.scale;
    array[at + 4] = q.x;
    array[at + 5] = q.y;
    array[at + 6] = q.z;
    array[at + 7] = q.w;
    array[at + 8] = (whale.swimPhase * species.swim.tempo) % (4 * Math.PI);
    array[at + 9] = whale.swimStrength * species.swim.amplitude;
    array[at + 10] = whale.turnBend;
    array[at + 11] = whale.opacity;
    array[at + 12] = individual.pattern;
    array[at + 13] = individual.strength;
    array[at + 14] = individual.white;
    array[at + 15] = individual.age;
    array[at + 16] = individual.dorsalHeight;
    array[at + 17] = individual.dorsalLean;
    array[at + 18] = individual.headScale;
    array[at + 19] = individual.tusk;
    for (let i = 0; i < 4; i++) array[at + 20 + i] = extra ? extra[i] : 0;
  }

  /** 全種と全変種の材質を 1 回ずつ描くメッシュ。形は 1 つを使い回すので、使い終わったら dispose する */
  function samples() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(9), 3));
    return variants.map(({ species }, i) => {
      const mesh = new THREE.Mesh(geometry, materialAt(i));
      mesh.frustumCulled = false;
      return { species, mesh };
    });
  }

  return {
    object: group,
    samples,
    speciesOf: (material: THREE.Material): SpeciesId | undefined =>
      variants[materials.indexOf(material as THREE.ShaderMaterial)]?.species,
    /** 直前の draw で描いた個体の種 */
    drawnSpecies: (): ReadonlySet<SpeciesId> => new Set(buckets.filter((bucket) => bucket.count > 0).map((bucket) => bucket.species)),
    hold(species: ReadonlySet<SpeciesId>) {
      held = species;
    },
    /** 遠くの粗さは数ミリ秒で作れるので先に頼み、初めて現れた個体がすぐ描けるようにする */
    preload() {
      for (const bucket of buckets) if (bucket.lod === 'far' || (style === 'lowPoly' && bucket.lod === 'lowPoly')) request(bucket);
    },
    /** 初めて現れた種で止まらないように、始める前に一度描いておく対象 */
    warmUpTargets: () => new THREE.Group().add(...samples().map((sample) => sample.mesh)),
    dispose() {
      for (const bucket of buckets) {
        if (bucket.batch) disposeGeometry(bucket.batch);
        bucket.batch = undefined;
      }
      for (const material of materials) material?.dispose();
      materials.fill(undefined);
      group.clear();
    },
    /** 同じ種、変種、粗さの個体は 1 回の描画にまとめる。camera を渡すと視界の外の個体を省く */
    draw(whales: readonly WhaleInstance[], viewpoint: Vec3, camera?: THREE.Camera) {
      if (camera) {
        projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        frustum.setFromProjectionMatrix(projection);
      }
      for (const bucket of buckets) bucket.count = 0;
      for (const whale of whales) {
        if (whale.opacity <= 0 || held.has(whale.individual.species)) continue;
        const { individual, position } = whale;
        const { species, variant, length } = individual;
        const distance = Math.hypot(position.x - viewpoint.x, position.y - viewpoint.y, position.z - viewpoint.z);
        const near = whale.lod ?? lodFor(distance, length, drawnLod.get(individual));
        drawnLod.set(individual, near);
        const lod = style === 'lowPoly' ? 'lowPoly' : near;
        let first = 0;
        while (buckets[first].species !== species || buckets[first].variant !== variant) first += LODS.length;
        if (camera) {
          sphere.center.set(position.x, position.y, position.z);
          sphere.radius = length;
          // 奥行きの 2 面は反転深度で意味が変わるので、上下左右の 4 面だけを見る
          let outside = false;
          for (let i = 0; i < 4; i++) outside ||= frustum.planes[i].distanceToPoint(sphere.center) < -sphere.radius;
          if (outside) {
            // 描かない個体のメッシュも頼んでおくと、振り向いたときに遅れて現れない
            request(buckets[first + LODS.indexOf(lod)]);
            continue;
          }
        }
        const bucket = resolve(first, LODS.indexOf(lod));
        if (bucket) bucket.list[bucket.count++] = whale;
      }
      for (const bucket of buckets) {
        const { count, list } = bucket;
        let { batch } = bucket;
        if (count === 0) {
          if (batch) batch.mesh.visible = false;
          continue;
        }
        if (!batch || batch.capacity < count) {
          if (batch) {
            group.remove(batch.mesh);
            disposeGeometry(batch);
          }
          const capacity = Math.max(count, (batch?.capacity ?? 0) * 2);
          batch = bucket.batch = createBatch(bucket.data!, materialAt(bucket.material), capacity);
        }
        const array = batch.buffer.array as Float32Array;
        for (let i = 0; i < count; i++) write(array, i * STRIDE, list[i]);
        batch.mesh.geometry.instanceCount = count;
        batch.mesh.visible = true;
        batch.buffer.needsUpdate = true;
      }
    },
  };
}
