import * as THREE from 'three';
import {
  farthestFirst,
  PUFF,
  PUFF_MIST,
  PUFF_STRIDE,
  PUFF_WATER,
  splashShape,
  writeCollarPuffs,
  writeSplashPuffs,
} from '../sim/spray';
import { smoothstep } from '../sim/math';
import { createSplashShares, followDetail, stepSplashShares } from '../sim/splashShare';
import { waveHeight } from '../sim/terrainWaves';
import { WET_BODIES, type Splash, type WaterFx } from '../sim/waterFx';
import { COMMON } from './glsl';
import { shader, type Lighting } from './material';
import { PASS_PARS, passOf } from './passageGlsl';
import { RIFT_CLIP_PARS } from './riftClip';
import { writeSeaSplash } from './seaSplash';
import { instances, particleGeometry, ringGrid, show, warmUpSamples } from './splashGeometry';
import { styleDefines, type StyleId } from './style';
import { createWaterDome } from './waterDome';

/** detail 1 のときの 1 回の着水の滴の数 */
const DROPLETS = 4200;
const DRIPS = 40;
/** 濡れた体 1 頭から流れ落ちる水の粒と、同時に描く頭数 */
const STREAM_DROPS = 2600;
const MAX_PUFFS = 2000;
/** 着水と飛び出しの膜と滴の枠。描くのは目立つ 4 件だが、入れ替わる間は薄れる側も残る */
const MAX_BURSTS = 8;
/** 泡立つ水を描く体の数 */
const MAX_COLLARS = 8;
const KINDS = { enter: 0, exit: 1, drip: 2 };

/** 白い水の明るさ。塊、膜、滴で揃える */
const SPRAY_PARS = /* glsl */ `
uniform float sunVeil;
uniform sampler2D sprayNoise;
/** 雲の影と、雲に隠れた太陽を引いた直射光 */
vec3 spraySun(vec3 p) { return sunColor * (1. - cloudShadow(p)) * (1. - .85 * sunVeil); }
/** 太陽に向かって見ると、細かい水は縁が光る */
float forwardScatter(vec3 view) {
  float c = max(dot(view, sunDir), 0.);
  float c2 = c * c, c8 = c2 * c2 * c2 * c2;
  return c8 * (.35 + .65 * c8);
}
`;

const puffVertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
${COMMON}
${SPRAY_PARS}
in vec4 iPlace; // xyz: 中心, w: 半径
in vec4 iLook; // x: 濃さ, y: 崩れ具合, z: 回転, w: 乱数
in vec4 iShade; // xyz: しぶき全体の中心からのずれ, w: 種類
in vec4 iMotion; // xyz: 速度, w: 真下の波の高さ
out vec3 vWorld, vSunView, vOffset, vSunLight;
out vec2 vUv;
flat out vec4 vLook;
flat out float vKind, vSea, vRadius;

void main() {
  float radius = iPlace.w;
  vec3 toEye = cameraPosition - iPlace.xyz;
  float distance_ = length(toEye);
  // カメラがしぶきの中に入ったとき、画面を覆う板を薄くする
  float alpha = iLook.x * smoothstep(radius * .7, radius * 2.6, distance_);
  vec3 ahead = toEye / max(distance_, 1e-3);
  vec3 right = normalize(cross(vec3(0., 1., 0.), ahead) + vec3(1e-4, 0., 0.));
  vec3 up = cross(ahead, right);
  // 霧は横に長い
  float wide = iShade.w > .5 && iShade.w < 1.5 ? 1.4 : 1.;
  // 勢いよく飛んでいる塊は、動きの向きに引き伸ばして筋にする
  vec2 motion = vec2(dot(iMotion.xyz, right), dot(iMotion.xyz, up));
  float speed = length(motion);
  // 止まりかけた塊も、水が落ちる向きに少し縦長にする
  float stretch = (iShade.w < .5 ? 1.3 : 1.) + min(speed * .11, 1.5);
  vec2 axis = speed > .5 ? motion / speed : vec2(0., 1.);
  vec2 across = vec2(axis.y, -axis.x);
  vec2 corner = (across * position.x * wide / sqrt(stretch) + axis * position.y * sqrt(stretch)) * radius;
  vWorld = iPlace.xyz + right * corner.x + up * corner.y;
  vUv = position.xy;
  vLook = vec4(alpha, iLook.yzw);
  vKind = iShade.w;
  vOffset = iShade.xyz;
  vSea = iMotion.w;
  vRadius = radius;
  vec2 sunScreen = vec2(dot(sunDir, right), dot(sunDir, up));
  vSunView = vec3(dot(sunScreen, across), dot(sunScreen, axis), dot(sunDir, ahead));
  vSunLight = spraySun(iPlace.xyz);
  gl_Position = alpha > .004 ? projectionMatrix * viewMatrix * vec4(vWorld, 1.) : vec4(2., 2., 2., 1.);
  #include <logdepthbuf_vertex>
}`;

const puffFragment = /* glsl */ `
#include <logdepthbuf_pars_fragment>
${COMMON}
${RIFT_CLIP_PARS}
${SPRAY_PARS}
in vec3 vWorld, vSunView, vOffset, vSunLight;
in vec2 vUv;
flat in vec4 vLook; // x: 濃さ, y: 崩れ具合, z: 回転, w: 乱数
flat in float vKind, vSea, vRadius;
out vec4 outColor;

void main() {
  #include <logdepthbuf_fragment>
  float round_ = max(1. - dot(vUv, vUv), 0.);
  float c = cos(vLook.z), s = sin(vLook.z);
  mat2 spin = mat2(c, s, -s, c);
  vec2 q = spin * vUv;
  vec2 at = vec2(vLook.w * 7.31, vLook.w * 3.17);
  vec4 clump = texture(sprayNoise, q * .34 + at);
  float fine = texture(sprayNoise, q * .9 + at.yx).a;
  vec3 view = normalize(vWorld - cameraPosition);
  float alpha;
  vec3 color;
  if (vKind > 1.5) {
    // 水の中の泡の雲。大きな濃淡の中を、細かい泡で埋める
    vec4 fine2 = texture(sprayNoise, q * 1.9 + at);
    float d = round_ * (.1 + 1.8 * clump.r) - .25 - vLook.y * .55;
    float body_ = smoothstep(0., .8, d);
    float bubbles = max(fine, fine2.a) * smoothstep(-.3, .3, d) * smoothstep(0., .3, round_);
    alpha = min(body_ * (.14 + .3 * fine2.r) + bubbles * .7, 1.);
    float lit = clamp(.45 + .35 * vOffset.y + .5 * (clump.r - .5) + bubbles * .5, 0., 1.);
    color = mix(waterMid * waterLight() * 1.6, waterBright * waterLight() * 1.3 + vSunLight * .14, lit);
  } else {
    float d = round_ * (.15 + 1.75 * clump.r) - .2 - vLook.y * .85;
    vec2 slope = (clump.gb - .5) * spin;
    vec3 n = normalize(vec3(vUv * .8 - slope * 1.7, sqrt(max(round_, .08))));
    float diffuse = clamp(dot(n, vSunView) * .55 + .45, 0., 1.);
    // しぶき全体の太陽の側は明るく、内側と裏は暗い
    float side = clamp(.62 + .55 * dot(vOffset, sunDir), .18, 1.);
    float height = clamp(.5 + .45 * vOffset.y + .3 * n.y, 0., 1.);
    float body_, speck;
    if (vKind > .5) {
      // 横に伸ばした濃淡で筋にする。板の縁が見えないように、縁へ向かって 2 乗で薄くする
      float wisp = texture(sprayNoise, vUv * vec2(.16, .7) + at.yx).r;
      body_ = min(smoothstep(0., 1.1, d) * smoothstep(.2, .75, wisp) * round_ * round_ * 1.6, 1.);
      speck = fine * round_ * round_ * .35;
      alpha = min(body_ * .8 + speck, 1.);
    } else {
      body_ = smoothstep(0., .6, d);
      // 縁は面で薄れるのではなく、粒にちぎれる
      speck = smoothstep(.12, .55, fine) * smoothstep(-.38, .12, d) * smoothstep(0., .25, round_);
      alpha = min(body_ * (.6 + .4 * fine) + speck * .9 * (1. - body_), 1.);
    }
    float crease = .74 + .26 * smoothstep(.15, .75, clump.r);
    // しぶきの奥側と低い内側は、手前の水に光を遮られて青灰に沈む
    float behind = clamp(dot(vOffset.xz, view.xz) / max(length(view.xz), 1e-3) * 2.2 + .1, 0., 1.);
    float core = (1. - smoothstep(.1, .8, length(vOffset.xz))) * (1. - smoothstep(-.3, .5, vOffset.y));
    // 体のまわりの泡は塊ではないので沈めない
    float shade = vKind > -.5 ? max(behind, core * .9) : 0.;
    color = vSunLight * diffuse * diffuse * side * .7 * crease * (1. - .8 * shade)
      + ambientColor * mix(vec3(.5, .64, .82), vec3(.92, .95, 1.), height) * (.62 + .2 * crease) * mix(vec3(1.), vec3(.41, .59, .73), shade)
      + vSunLight * forwardScatter(view) * (1. - .75 * body_) * 1.3
      + vSunLight * speck * diffuse * .12;
  }
  alpha *= vLook.x * step(1e-4, round_);
  if (vKind > 1.5) {
    // 泡の雲は水面の上に出さない
    alpha *= smoothstep(.2, 1.8, vSea - vWorld.y);
  } else {
    // 波との境目を直線にしない
    alpha *= smoothstep(vSea, vSea + .3 + vRadius * .7, vWorld.y + (clump.r - .5) * vRadius * .8);
    if (underwaterPixel(vWorld)) discard;
  }
  if (alpha < .006 || riftKept(vWorld) < 0.) discard;
  outColor = vec4(applyFog(color, vWorld), alpha);
}`;

const dropletVertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
${COMMON}
${SPRAY_PARS}
uniform float pixelAngle;
in vec2 corner;
in float particle;
in vec4 iPlace; // xyz: 起きた場所, w: 経った秒数
in vec4 iForm; // x: 体長, y: 強さ, z: 種類, w: 乱数の種
in vec4 iShare; // x: 濃さ
in vec4 iPass; // 体の通り抜け方
in vec4 iShape; // x: 届く高さ, y: 根元の半径, z: 届くまでの秒, w: 体の向き
${PASS_PARS}
out vec3 vWorld, vSunLight;
out vec2 vUv;
out float vAlpha, vGlint;
flat out float vBubble;

void main() {
  int i = int(particle), seed = int(iForm.w);
  float h1 = hash2(ivec2(i, seed)), h2 = hash2(ivec2(i + 101, seed)), h3 = hash2(ivec2(i + 211, seed)), h4 = hash2(ivec2(i + 307, seed)), h5 = hash2(ivec2(i + 409, seed));
  float size = iForm.x, power = .45 + .55 * iForm.y, kind = iForm.z, age = iPlace.w;
  float height = iShape.x, spread = iShape.y, rise = iShape.z;
  vec2 forward = vec2(cos(iShape.w), sin(iShape.w)), side = vec2(-forward.y, forward.x);
  float turn = h1 * 6.2832;
  vec3 center = iPlace.xyz, velocity = vec3(0.);
  float radius = (.016 + .06 * h5 * h5 * h5 * (.6 + .4 * power)) * clamp(size / 14., .4, 1.25);
  float alpha = 0.;
  vBubble = 0.;
  if (kind > 1.5) {
    // 尾びれから落ちる滴の筋
    float l = age - h3 * .35;
    center.xz += vec2(cos(turn), sin(turn)) * size * .3 * sqrt(h2);
    center.y -= size * .06 * h4 + 4.9 * max(l, 0.) * max(l, 0.);
    velocity = vec3(0., -9.8 * max(l, 0.) - .5, 0.);
    alpha = step(0., l) * (1. - smoothstep(.9, 1.6, l));
  } else {
    // 先頭から何個で打ち切っても役が同じ割合で残り、描く数を変えても粒の役が変わらないように、番号を黄金比で散らす
    float role = fract(particle * .618034);
    vec4 pass = iPass;
    float span = abs(pass.x);
    // 出るときは、先の端から弾ける粒と、尾びれが跳ね上げる粒を分ける
    float part = hash2(ivec2(i + 601, seed));
    bool head = kind > .5 && part < .2, tail = kind > .5 && part > .9;
    float u = head ? 0. : tail ? 1. : hash2(ivec2(i + 503, seed));
    float girth = passGirth(pass, u);
    if (role > .92) {
      // 水の中の泡
      float since = max(age - u * span, 0.);
      float sink = smoothstep(0., .45, since);
      float depth = size * (kind < .5 ? .42 : .16) * power * h2;
      vec2 around = vec2(cos(turn), sin(turn)) * spread * (.1 + .9 * h3 * h3) * (1. + .25 * age);
      center.xz += forward * around.x + side * around.y * .7 + passAt(pass, u);
      center.y = min(-depth * sink + (.6 + 2.2 * h4) * since, -.9) + sin(age * 5. + turn) * .08;
      radius = .025 + .11 * h5 * h5 * h5;
      alpha = step(.001, since) * step(u * span, pass.w) * (1. - smoothstep(1.2 + 2. * h4, 2.6 + 2.6 * h4, since));
      vBubble = 1.;
    } else {
      // 同じ向きと勢いの滴をまとめて、筋のある王冠にする
      float jet = floor(h1 * 26.);
      float j1 = hash2(ivec2(int(jet) + 7, seed)), j2 = hash2(ivec2(int(jet) + 61, seed));
      turn = (jet + .5 + (h4 - .5) * 1.6) / 26. * 6.2832 + float(seed);
      bool column = role > .62 && role < .8 && kind < .5;
      // 頭のまわりの水は、ひと固まりで弾ける
      if (head) radius *= 1.7;
      float delay = column ? span + rise * (.05 + .25 * h3) : u * span + rise * (head ? .05 : .2) * h3 * h3;
      float l = age - delay;
      float k = .55 + .7 * h2;
      float up = sqrt(19.6 * height * (column ? .3 + 1.2 * h2 : (.08 + .95 * j1) * (.35 + .65 * h2))) * 1.12;
      float out_ = spread / rise * (column ? .25 * h4 : (.35 + 1.5 * j2) * (.45 + .55 * h4) * (kind < .5 ? 1.35 : .7));
      if (role > .8) { up *= .45; out_ *= 1.8; }
      if (kind > .5) {
        up *= head ? 1.1 : sqrt(girth) * 1.15;
        out_ *= head ? 2.4 : tail ? 1.8 : .5 + .5 * girth;
      } else if (!column) {
        out_ *= mix(1., .45 + .75 * u, passLong(pass));
      }
      vec2 dir = vec2(cos(turn), sin(turn));
      vec2 flat_ = forward * dir.x * 1.3 + side * dir.y * .85;
      float t = max(l, 0.);
      float fade_ = exp(-k * t);
      float travel = (1. - fade_) / k;
      float base_ = column ? spread * .15 * h4 : kind < .5 ? spread * (.25 + .4 * h3) * mix(1., .45 + .75 * u, passLong(pass)) : size * GIRTH_RATIO * girth * (.8 + .4 * h3);
      float down = column ? smoothstep(0., 1.2, t - up / 14.) : 0.;
      center.xz += flat_ * (base_ + out_ * travel + down * spread * (.2 + .8 * j2)) + (column ? vec2(0.) : passAt(pass, u));
      center.y += (up + 9.8 / k) * travel - 9.8 / k * t + .1;
      float falling = column ? step(0., t - up / 14.) * (1. - step(1.2, t - up / 14.)) : 0.;
      velocity = vec3(flat_.x * out_ * fade_, (up + 9.8 / k) * fade_ - 9.8 / k, flat_.y * out_ * fade_);
      velocity.xz += flat_ * falling * spread * (.2 + .8 * j2);
      alpha = step(0., l) * step(delay, pass.w) * (1. - smoothstep(1.6 + 1.2 * h4, 2.6 + 1.6 * h4, t / max(rise, .5))) * smoothstep(-.3, .3, center.y) * (1. - .5 * down);
      radius *= 1. - .35 * smoothstep(.5, 2.5, t);
    }
  }
  float distance_ = length(center - cameraPosition);
  // 1 画素より細い滴は太らせて、そのぶん薄くする
  float thin = max(radius, distance_ * pixelAngle * .75);
  alpha *= radius / thin * .5 + .5 * min(radius * radius / (thin * thin) * 3., 1.);
  alpha *= smoothstep(2., 7., distance_);
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 top = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec2 motion = vec2(dot(velocity, right), dot(velocity, top));
  float speed = length(motion);
  vec2 axis = speed > .3 ? motion / speed : vec2(0., 1.);
  // 写真の露出の間に動く長さ
  float stretch = vBubble > .5 ? 0. : min(speed / 90., .5);
  vec2 offset = axis * corner.x * (thin + stretch) + vec2(-axis.y, axis.x) * corner.y * thin;
  vec3 world = center + right * offset.x + top * offset.y;
  alpha *= thin / (thin + stretch * .5);
  vUv = corner;
  vAlpha = alpha * iShare.x;
  vWorld = world;
  vSunLight = spraySun(center);
  vGlint = step(.9, h2) * (.5 + .5 * sin(age * 23. + h3 * 40.));
  gl_Position = alpha > .004 ? projectionMatrix * viewMatrix * vec4(world, 1.) : vec4(2., 2., 2., 1.);
  #include <logdepthbuf_vertex>
}`;

const dropletFragment = /* glsl */ `
#include <logdepthbuf_pars_fragment>
${COMMON}
${RIFT_CLIP_PARS}
${SPRAY_PARS}
in vec3 vWorld, vSunLight;
in vec2 vUv;
in float vAlpha, vGlint;
flat in float vBubble;
out vec4 outColor;

void main() {
  #include <logdepthbuf_fragment>
  float d = length(vUv);
  float alpha = (1. - smoothstep(.35, 1., d)) * vAlpha;
  vec3 view = normalize(vWorld - cameraPosition);
  vec3 color = vSunLight * (.34 + 2.2 * forwardScatter(view) + 1.3 * vGlint) + ambientColor * .9;
  if (vBubble > .5) {
    color = waterBright * waterLight() * 1.7 + vSunLight * .16;
    alpha *= .35 + .55 * smoothstep(.2, .7, d);
  } else if (underwaterPixel(vWorld)) {
    discard;
  }
  if (alpha < .006 || riftKept(vWorld) < 0.) discard;
  outColor = vec4(applyFog(color, vWorld), alpha);
}`;

const streamVertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
${COMMON}
${SPRAY_PARS}
uniform float pixelAngle;
in vec2 corner;
in float particle;
in vec4 iPlace; // xyz: 体の中心, w: 秒
in vec4 iForm; // x: 体長, y: 濡れ具合, z: 向き, w: 上下の傾き
in vec4 iShape; // xyz: 体の速度, w: 飛び出してからの秒数
in vec4 iShare; // x: 現れ具合
out vec3 vWorld, vSunLight;
out vec2 vUv;
out float vAlpha, vGlint;
flat out float vBubble;

void main() {
  int i = int(particle);
  float h1 = hash2(ivec2(i, 1)), h2 = hash2(ivec2(i, 2)), h3 = hash2(ivec2(i, 3)), h4 = hash2(ivec2(i, 4));
  float L = iForm.x, amount = iForm.y, yaw = iForm.z, pitch = iForm.w;
  vec3 forward = vec3(cos(pitch) * cos(yaw), sin(pitch), cos(pitch) * sin(yaw));
  vec3 side = vec3(-sin(yaw), 0., cos(yaw));
  vec3 up = cross(side, forward);
  // 水は決まった所から筋になって落ちる。尾びれ、胸びれ、胴の下側と背
  int stream = int(h1 * 44.);
  float s1 = hash2(ivec2(stream, 11)), s2 = hash2(ivec2(stream, 12)), s3 = hash2(ivec2(stream, 13));
  float along, across, lift;
  if (stream < 12) {
    along = -.47 - .03 * s1;
    across = (s2 - .5) * .28;
    lift = 0.;
  } else if (stream < 20) {
    float out_ = .09 + .2 * s2;
    along = .16 - out_ * .45;
    across = out_ * (s1 > .5 ? 1. : -1.);
    lift = -.05 - out_ * .12;
  } else {
    along = -.4 + .8 * s1;
    float girth = .088 * sqrt(max(1. - 3. * along * along, .1));
    float a = -1.5708 + (s2 - .5) * (s3 > .8 ? 6.2832 : 3.2);
    across = cos(a) * girth;
    lift = sin(a) * girth;
  }
  vec3 source = iPlace.xyz + (forward * (along + (h3 - .5) * .012) + side * (across + (h4 - .5) * .01) + up * lift) * L;
  float age = fract(iPlace.w * (.75 + .3 * s3) + h2) * 1.3;
  const float k = .9;
  float fade_ = exp(-k * age);
  // 体の速度を受け継いで離れ、空気に遅れていく
  float lag = age - (1. - fade_) / k;
  vec3 center = source - iShape.xyz * lag * .8;
  center.y -= 9.8 / k * lag;
  // 筋はまっすぐな線にならないように、落ちながら揺れて広がる
  center += (vec3(h3, h4, fract(h3 * 17.)) - .5) * age * (.8 + 1.8 * h2);
  center += side * sin(age * 6. + s1 * 40. + iPlace.w * 3.) * age * .5 + forward * sin(age * 9. + s2 * 50.) * age * .25;
  vec3 velocity = -iShape.xyz * (1. - fade_) * .8 - vec3(0., 9.8 / k * (1. - fade_), 0.);
  float radius = (.012 + .05 * h4 * h4 * h4) * clamp(L / 14., .4, 1.25) * (1. + age * .4);
  // 水はひと続きには落ちず、塊になって切れる
  float gush = smoothstep(-.5, .6, sin((iPlace.w - age) * (7. + 5. * s2) + s3 * 40.));
  // 飛び出すより前に体を離れた水は無い
  float alpha = iShare.x * step(age, iShape.w) * smoothstep(0., .25, amount) * step(h3, .35 + amount) * smoothstep(0., .06, age) * (1. - smoothstep(.8, 1.3, age))
    * smoothstep(-.2, .4, source.y) * smoothstep(-.1, .3, center.y) * (.2 + .8 * gush);
  float distance_ = length(center - cameraPosition);
  float thin = max(radius, distance_ * pixelAngle * .75);
  alpha *= radius / thin * .5 + .5 * min(radius * radius / (thin * thin) * 3., 1.);
  alpha *= smoothstep(2., 7., distance_);
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 top = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec2 motion = vec2(dot(velocity, right), dot(velocity, top));
  float speed = length(motion);
  vec2 axis = speed > .3 ? motion / speed : vec2(0., 1.);
  float stretch = min(speed / 50., .3);
  vec2 offset = axis * corner.x * (thin + stretch) + vec2(-axis.y, axis.x) * corner.y * thin;
  vec3 world = center + right * offset.x + top * offset.y;
  vUv = corner;
  vAlpha = alpha * .85 * thin / (thin + stretch * .35);
  vWorld = world;
  vSunLight = spraySun(center);
  vGlint = step(.9, h2) * (.5 + .5 * sin(age * 23. + h3 * 40.));
  vBubble = 0.;
  gl_Position = alpha > .004 ? projectionMatrix * viewMatrix * vec4(world, 1.) : vec4(2., 2., 2., 1.);
  #include <logdepthbuf_vertex>
}`;

const sheetVertex = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
${COMMON}
${SPRAY_PARS}
/** x: 一周の中の位置、y: 根元 0 から先端 1、z: 0 は外の膜、1 は内の膜 */
in vec3 grid;
uniform float innerSheet;
in vec4 iPlace, iForm, iShape, iShare, iPass;
${PASS_PARS}
out vec3 vWorld, vSunLight;
out vec2 vGrid;
out float vAge, vAlpha, vSeed;

void main() {
  float size = iForm.x, kind = iForm.z, seed = iForm.w;
  float height = iShape.x, spread = iShape.y, rise = iShape.z;
  float inner = grid.z;
  vec4 pass = iPass;
  float span = abs(pass.x);
  bool leaving = kind > .5;
  // 出るときの外の膜は胴の際に引き上げられる水、内の膜は先の端で弾ける王冠
  bool skirt = leaving && inner < .5;
  // 引き返した体では、そこで通り抜けが終わる
  float end = min(span, pass.w);
  float u = leaving && !skirt ? 0. : clamp(min(iPlace.w, pass.w) / max(span, .01), 0., 1.);
  float grown = leaving || inner > .5 ? 1. : mix(1., .45 + .75 * u, passLong(pass));
  float l = max(iPlace.w - (leaving ? 0. : inner * (span + rise * .15)), 0.);
  float v = grid.y;
  float a = grid.x * 6.2832;
  vec2 dir = vec2(cos(a), sin(a));
  // 指のように伸びる所と、低い所
  float finger = noise3(vec3(dir * 2.6, seed * 1.7 + inner * 5.));
  finger = finger * finger * 1.5 + noise3(vec3(dir * 8., seed * 3.1)) * .45;
  float up = sqrt(19.6 * height * (inner > .5 ? .42 : .22) * (.15 + finger));
  float top = max(up * l - 4.9 * l * l, 0.);
  float out_ = 1. - exp(-l / rise * 1.6);
  float base_ = spread * (inner > .5 ? .3 : .5) * (.55 + .9 * noise3(vec3(dir * 3.3, seed * 7.))) * (.8 + (kind < .5 ? 1. : .35) * out_);
  float flare = v * v * spread * (kind < .5 ? .45 : .12) * min(l / rise, 1.1) * (.6 + .7 * finger);
  float wobble = (noise3(vec3(dir * 4.5, v * 3. - l * 2. + seed)) - .5) * spread * .3 * v;
  float radius = (base_ + flare + wobble) * grown;
  float fade_ = 1. - smoothstep(.75, 1.5, l / rise);
  float aged = l / rise;
  if (skirt) {
    float girth = passGirth(pass, u);
    top = height * .6 * (.25 + finger * .6) * girth * smoothstep(0., .15, l) * (1. - smoothstep(end, end + .6, l));
    radius = size * GIRTH_RATIO * girth * (1.05 + .25 * v + .8 * v * v) * (.85 + .25 * finger) + wobble * .4;
    fade_ = step(.001, top) * (1. - smoothstep(end + .3, end + .6, l));
    // 体が抜ける間は穴があかないまま、模様だけ流れ落ちる
    aged = l / max(end, rise) * .35 + max(l - end, 0.) / rise;
  } else if (leaving) {
    radius *= .75;
  }
  vec2 forward = vec2(cos(iShape.w), sin(iShape.w)), side = vec2(-forward.y, forward.x);
  vec2 flat_ = forward * dir.x * 1.35 + side * dir.y * (kind < .5 ? .85 : .6);
  float ground = .1;
  vec2 at = passAt(pass, u);
  vec3 world = iPlace.xyz + vec3(flat_.x * radius + at.x, ground + v * top, flat_.y * radius + at.y);
  vWorld = world;
  vGrid = vec2(grid.x, v);
  vAge = aged;
  vSeed = seed + inner * 3.7;
  // 頂点ごとに画面外へ飛ばすと、残る頂点との間に細長い三角形ができる。膜ごとまとめて消す
  if (!leaving && inner > .5) fade_ *= step(span, pass.w);
  vAlpha = step(.001, l) * fade_ * iShare.x * (inner > .5 ? innerSheet : 1.);
  vSunLight = spraySun(world);
  gl_Position = vAlpha > 0. ? projectionMatrix * viewMatrix * vec4(world, 1.) : vec4(2., 2., 2., 1.);
  #include <logdepthbuf_vertex>
}`;

const sheetFragment = /* glsl */ `
#include <logdepthbuf_pars_fragment>
${COMMON}
${RIFT_CLIP_PARS}
${SPRAY_PARS}
in vec3 vWorld, vSunLight;
in vec2 vGrid;
in float vAge, vAlpha, vSeed;
out vec4 outColor;

void main() {
  #include <logdepthbuf_fragment>
  float u = vGrid.x, v = vGrid.y;
  // 模様の周期の整数倍で読んで、一周の継ぎ目を消す
  float web = texture(sprayNoise, vec2(u * 7., v * .55 - vAge * .35) + vSeed * .31).r;
  float streak = texture(sprayNoise, vec2(u * 19. + vSeed, v * .28 - vAge * .5)).r;
  float grain = texture(sprayNoise, vec2(u * 23., v * 1.7 - vAge * 1.1) + vSeed * .57).a;
  float n = web * .6 + streak * .4;
  // 先と、時間が経った所から穴があく
  float hole = .16 + .46 * v + .42 * smoothstep(.1, 1., vAge);
  float water = smoothstep(hole, hole + .09, n);
  // 穴の縁には水が集まって白く見える
  float rim = water * (1. - smoothstep(.03, .2, n - hole));
  float spray = grain * smoothstep(hole - .2, hole + .05, n);
  vec3 view = normalize(vWorld - cameraPosition);
  vec3 across = cross(dFdx(vWorld), dFdy(vWorld));
  vec3 normal = across / max(length(across), 1e-6);
  if (dot(normal, view) > 0.) normal = -normal;
  float fresnel = .03 + .97 * pow(clamp(1. + dot(normal, view), 0., 1.), 4.);
  vec3 mirrored = skyColor(reflect(view, normal) * vec3(1., sign(reflect(view, normal).y + 1e-4), 1.));
  float foam = clamp(rim * .85 + spray * .8 + smoothstep(.55, 1., v) * .45 , 0., 1.);
  vec3 white = vSunLight * (.34 + .22 * streak + 1.4 * forwardScatter(view)) + ambientColor * .75;
  // 透ける所は、海の色を薄く引いて、空を映す
  vec3 clear_ = mix(waterBright * waterLight() * .9 + ambientColor * .22, mirrored, clamp(fresnel + .2, 0., 1.));
  clear_ += vSunLight * pow(max(dot(reflect(view, normal), sunDir), 0.), 80.) * 3.;
  vec3 color = mix(clear_, white, foam);
  float alpha = max(water * (.26 + .45 * fresnel + .6 * foam), spray * .75);
  alpha *= vAlpha * .85 * (1. - smoothstep(.7, 1., v - (grain + web - .8) * .35)) * smoothstep(0., .25, v + (web - .5) * .3) * smoothstep(2., 8., length(vWorld - cameraPosition));
  if (alpha < .008 || underwaterPixel(vWorld) || riftKept(vWorld) < 0.) discard;
  outColor = vec4(applyFog(color, vWorld), min(alpha, 1.));
}`;

/** 写実の水しぶき。白い水の塊と霧と泡の雲、水の膜、滴。quality().detail は粒の数の割合 (1 が全部) で、毎フレーム読む */
export function createRealisticSplash(lighting: Lighting, style: StyleId, fx: WaterFx, quality: () => { readonly detail: number } = () => ({ detail: 1 })) {
  const uniforms = {
    ...lighting,
    innerSheet: { value: 1 },
    pixelAngle: { value: 0.001 },
  };
  const material = (vertexShader: string, fragmentShader: string) =>
    shader({
      defines: styleDefines(style),
      uniforms,
      vertexShader,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

  const puffGeometry = new THREE.InstancedBufferGeometry();
  puffGeometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  puffGeometry.setIndex([0, 1, 2, 0, 2, 3]);
  const puffs = instances(puffGeometry, ['iPlace', 'iLook', 'iShade', 'iMotion'], MAX_PUFFS);
  const written = new Float32Array(MAX_PUFFS * PUFF_STRIDE);

  const names = ['iPlace', 'iForm', 'iShape', 'iShare', 'iPass'];
  const sheet = ringGrid(96, 14, 2);
  const sheets = instances(sheet, names, MAX_BURSTS);
  const spray = particleGeometry(DROPLETS);
  const sprays = instances(spray, names, MAX_BURSTS);
  const drip = particleGeometry(DRIPS);
  const drips = instances(drip, names, fx.splashes.length);
  const stream = particleGeometry(STREAM_DROPS);
  const streams = instances(stream, names, WET_BODIES);
  const dropletMaterial = material(dropletVertex, dropletFragment);

  const meshes = [
    new THREE.Mesh(sheet, material(sheetVertex, sheetFragment)),
    new THREE.Mesh(puffGeometry, material(puffVertex, puffFragment)),
    new THREE.Mesh(spray, dropletMaterial),
    new THREE.Mesh(drip, dropletMaterial),
    new THREE.Mesh(stream, material(streamVertex, dropletFragment)),
  ];
  const drawingSize = new THREE.Vector2();
  meshes.forEach((mesh, i) => {
    mesh.frustumCulled = false;
    mesh.visible = false;
    // 雲の層 (clouds.ts の 1 と 2) より後に描く
    mesh.renderOrder = [4, 3, 5, 5, 5][i]!;
    mesh.onBeforeRender = (renderer, _scene, camera) => {
      const height = renderer.getRenderTarget()?.height ?? renderer.getDrawingBufferSize(drawingSize).y;
      uniforms.pixelAngle.value = 2 / (camera.projectionMatrix.elements[5]! * height);
    };
  });
  const dome = createWaterDome(lighting, style, fx);
  const object = new THREE.Group().add(...meshes, dome.mesh);

  const scratch = { distance: new Float32Array(MAX_PUFFS), order: new Uint16Array(MAX_PUFFS) };

  /** share は膜と滴の濃さ */
  const put = (array: Float32Array, index: number, splash: Splash, origin: { x: number; z: number }, time: number, share = 1) => {
    const { height, radius, rise } = splashShape(splash);
    array.set(
      [
        splash.x - origin.x,
        // 膜と滴の根元を、起きた場所の波に合わせる
        splash.kind === 'drip' ? splash.y : waveHeight(splash.x, splash.z, time),
        splash.z - origin.z,
        fx.time - splash.start,
        splash.size,
        splash.strength,
        KINDS[splash.kind],
        splash.seed,
        height,
        radius,
        rise,
        splash.yaw,
        share,
        0,
        0,
        0,
        ...passOf(splash),
      ],
      index * names.length * 4,
    );
  };

  const shares = createSplashShares();

  /** いま描いている割合。quality が変わっても、粒が一度に消えないように少しずつ追う */
  let detail: number | null = null;
  let drawnAt = 0;
  const follow = () => {
    detail = followDetail(detail, quality().detail, fx.time - drawnAt);
    drawnAt = fx.time;
    const drops = Math.round(DROPLETS * detail);
    // 四角 1 枚は添字 6 個
    spray.setDrawRange(0, drops * 6);
    stream.setDrawRange(0, Math.round(STREAM_DROPS * detail) * 6);
    uniforms.innerSheet.value = smoothstep((detail - 0.45) / 0.2);
    sheet.setDrawRange(0, uniforms.innerSheet.value > 0 ? Infinity : sheet.index!.count / 2);
    return detail;
  };

  return {
    object,
    warmUpTargets: () => warmUpSamples([...meshes, dome.mesh]),
    draw(origin: { x: number; z: number }, time: number, eye: { x: number; y: number; z: number }) {
      const share = follow();
      dome.draw(origin, time);
      writeSeaSplash(lighting, fx, origin);
      let dripCount = 0;
      for (const splash of fx.splashes) {
        if (splash.start >= 0 && splash.kind === 'drip') put(drips.array, dripCount++, splash, origin, time);
      }
      const world = { x: eye.x + origin.x, y: eye.y, z: eye.z + origin.z };
      const bursts = stepSplashShares(shares, fx.splashes, fx.time, world);

      let count = 0;
      const collars = Math.min(fx.collars.length, MAX_COLLARS);
      for (let i = 0; i < collars; i++) count = writeCollarPuffs(written, count, fx.collars[i]!, time, share);
      for (const { splash, billow } of bursts) count = writeSplashPuffs(written, count, splash, fx.time - splash.start, billow * share);
      for (let i = 0; i < count; i++) {
        const o = i * PUFF_STRIDE;
        written[o + PUFF.x] = written[o + PUFF.x]! - origin.x;
        written[o + PUFF.z] = written[o + PUFF.z]! - origin.z;
      }
      const order = farthestFirst(written, count, eye, scratch);
      for (let i = 0; i < count; i++) {
        const from = order[i]! * PUFF_STRIDE;
        const to = i * PUFF_STRIDE;
        for (let k = 0; k < PUFF_STRIDE; k++) puffs.array[to + k] = written[from + k]!;
        const kind = written[from + PUFF.kind];
        const sea =
          kind === PUFF_WATER ? 0 : waveHeight(written[from + PUFF.x]! + origin.x, written[from + PUFF.z]! + origin.z, time);
        // 霧は波に乗らない
        if (kind !== PUFF_MIST) puffs.array[to + PUFF.y] = puffs.array[to + PUFF.y]! + sea;
        puffs.array[to + PUFF_STRIDE - 1] = sea;
      }
      show(meshes[1], puffGeometry, puffs.buffer, count);

      let shown = 0;
      // 枠が足りなければ目立たないものを落とし、目立つ着水を後に描く
      for (const { splash, body } of bursts.filter((burst) => burst.body > 0).slice(0, MAX_BURSTS).reverse()) {
        put(sheets.array, shown, splash, origin, time, body);
        put(sprays.array, shown++, splash, origin, time, body);
      }
      show(meshes[0], sheet, sheets.buffer, shown);
      show(meshes[2], spray, sprays.buffer, shown);
      show(meshes[3]!, drip, drips.buffer, dripCount);
      const wet = Math.min(fx.wet.length, WET_BODIES);
      for (let i = 0; i < wet; i++) {
        const body = fx.wet[i]!;
        const x = body.x - origin.x;
        const z = body.z - origin.z;
        streams.array.set([x, body.y, z, fx.time % 600, body.length, body.amount, body.yaw, body.pitch, body.vx, body.vy, body.vz, body.since, body.show, 0, 0, 0], i * names.length * 4);
        lighting.wetBody.value[i]!.set(x, body.y, z, body.length);
      }
      lighting.wetAmount.value.set(wet > 0 ? fx.wet[0]!.amount * fx.wet[0]!.show : 0, wet > 1 ? fx.wet[1]!.amount * fx.wet[1]!.show : 0);
      show(meshes[4]!, stream, streams.buffer, wet);
    },
  };
}
