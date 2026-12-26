/** 陸が detailMap を読むときの異方性フィルタの上限 */
export const REALISTIC_LAND_ANISOTROPY = 2;

/**
 * 写実の陸の地肌。terrain.ts のフラグメントシェーダーに差し込む。
 * 模様の周期 (p を割る数) は PATTERN_PERIOD を割り切る数にする。割り切れないと、原点を移すたびに模様が跳ぶ
 */
export const REALISTIC_LAND = /* glsl */ `
struct Ground {
  vec3 color;
  vec3 normal;
  /** 波打ち際の濡れた砂の照り (0〜1) */
  float wet;
};

/**
 * 崖の面に横から貼る模様。u は面に沿う水平の座標、along はその向き。
 * big は溝とひび、fine は岩の粒。bump は面の傾きに足すずれ
 */
void wallSample(float u, vec3 along, float weight, float h, vec2 ddx, vec2 ddy, float dist,
    inout vec2 big, inout vec2 fine, inout vec3 bump) {
  vec2 scale = vec2(1. / 256., 1. / 320.);
  vec4 a = textureGrad(detailMap, vec2(u, h) * scale, ddx * scale, ddy * scale);
  // 粒を横に長くして、岩棚の形にする。少し傾けて、水平の縞にそろわないようにする
  vec4 b = textureGrad(detailMap, vec2(u, h * 3. + u / 8.) / 128., vec2(ddx.x, ddx.y * 3. + ddx.x / 8.) / 128., vec2(ddy.x, ddy.y * 3. + ddy.x / 8.) / 128.);
  big += a.rg * weight;
  fine += b.rg * weight;
  vec2 slope = (a.ba - .5) * 2.2 + (b.ba - .5) * 1.4 * exp(-dist / 900.);
  // 近くだけ読む細かい割れ目。遠ざかる間に薄れるので、読むのをやめる所に境目は出ない
  float closeness = 1. - smoothstep(150., 450., dist);
  if (closeness > 0.) {
    vec4 c = textureGrad(detailMap, vec2(u, h * 2.) / 32., vec2(ddx.x, ddx.y * 2.) / 32., vec2(ddy.x, ddy.y * 2.) / 32.);
    fine.x += (c.r - .5) * .6 * closeness * weight;
    slope += (c.ba - .5) * 1.6 * closeness;
  }
  bump += (along * slope.x + vec3(0., slope.y, 0.)) * weight;
}

Ground realisticGround(vec2 p, vec3 at, float h, vec3 n, float nz, float woods, float dist) {
  vec3 sand = vec3(.36, .30, .20), grass = vec3(.078, .108, .032), forest = vec3(.020, .038, .014);
  float sl = n.y;
  // 分岐の中では微分が定まらないので、先に求める
  vec3 dx = dFdx(at), dy = dFdy(at);
  float near = exp(-dist / 2500.);
  vec4 canopy = texture(detailMap, p / 256.);
  vec4 grain = texture(detailMap, p / 64.);
  vec4 broad = texture(detailMap, p / 512.);
  float closeUp = exp(-dist / 220.);
  // どこも closeUp を掛けて使うので、効かない遠さでは読まない
  vec4 pebble = closeUp > .02 ? mix(vec4(.5), textureGrad(detailMap, p / 16., dx.xz / 16., dy.xz / 16.), smoothstep(.02, .05, closeUp)) : vec4(.5);

  vec3 color = mix(grass, forest, smoothstep(.43, .57, woods));
  float clump = canopy.r + (grain.r - .5) * .9 + (pebble.g - .5) * .5 * closeUp;
  color *= mix(1., .7, smoothstep(.48, .72, clump) * near);
  color *= mix(1., 1.22, (1. - smoothstep(.28, .5, clump)) * near);
  float open = 1. - smoothstep(.45, .6, woods);
  color = mix(color, vec3(.17, .135, .055), smoothstep(.45, .8, broad.g + (canopy.g - .5) * .45 + (grain.b - .5) * .3) * .7 * open);
  color = mix(color, vec3(.13, .095, .06), smoothstep(.68, .9, grain.g + (canopy.g - .5) * .6 + (pebble.g - .5) * .5 * closeUp) * .65 * open * near);
  color *= 1. + (pebble.r - .5) * .7 * closeUp;
  color = mix(color, vec3(.11, .09, .045), smoothstep(.55, .8, nz) * .35);
  vec3 bump = vec3((broad.ba - .5) * .7 + (canopy.ba - .5) * .5 * near + (grain.ba - .5) * .35 * exp(-dist / 600.), 0.).xzy;

  // rocky は、木を生やさない範囲を決める sim/forest.ts の soil と同じ式
  float rocky = (h - 520.) / 900. - (sl - .72) * 1.1 + (nz - .5) * .4;
  float snowy = min((h - 1020.) / 420., .55) + min((sl - .76) * 2.6, .36) + (nz - .5) * .5;
  if (rocky > -.2 || (snowy > -.7 && h > 620.)) {
    vec2 big = vec2(0.), fine = vec2(0.);
    vec3 wall = vec3(0.);
    // 急な面は横から模様を貼る。向きが偏っている所は、片側だけを読む
    vec2 side = pow(abs(n.xz), vec2(4.));
    side /= max(side.x + side.y, 1e-4);
    side = clamp((side - .2) / .6, 0., 1.);
    // ゆるい面では使わずに捨てるので読まない
    float steep = 1. - smoothstep(.7, .88, sl);
    side *= step(1e-4, steep);
    if (side.x > 0.) wallSample(p.y, vec3(0., 0., 1.), side.x, h, vec2(dx.z, dx.y), vec2(dy.z, dy.y), dist, big, fine, wall);
    if (side.y > 0.) wallSample(p.x, vec3(1., 0., 0.), side.y, h, vec2(dx.x, dx.y), vec2(dy.x, dy.y), dist, big, fine, wall);
    // ゆるい面は横から貼ると模様が伸びるので、上から読んだ模様に替える
    big = mix(canopy.rg, big, steep);
    fine = mix(grain.rg, fine, steep);

    float rock = smoothstep(-.02, .08, rocky + (grain.r - .5) * .22 + (canopy.g - .5) * .14);
    // 雪は、ゆるい面と溝に残り、急な岩の出っ張りで途切れる
    float held = snowy + (.5 - big.x) * 1.3 + (.5 - fine.x) * .5 + (grain.r - .5) * .2;
    // 木の生える高さ (sim/forest.ts の TREE_LINE) より下と、この分岐に入らない所では 0
    float reach = smoothstep(620., 720., h) * smoothstep(-.7, -.45, snowy);
    float cover = smoothstep(-.05, .12, held) * reach;
    float dust = smoothstep(-.55, 0., held) * reach * smoothstep(.45, .7, fine.y + (pebble.r - .5) * .4 * closeUp) * .75;
    float snow = max(cover, dust);
    vec3 white = vec3(.58, .63, .71) * (.86 + .28 * canopy.g) * (.94 + .12 * grain.g);

    // 雪が覆い切る所の岩は、見えないので作らない
    if (rock > 0. && cover < 1.) {
      // 地層。水平から少し傾ける (p.x の周期ずれが層の周期の整数倍になる傾き)
      vec2 layerScale = vec2(1. / 1024., 1. / 128.);
      float strata = textureGrad(detailMap, vec2(p.x + p.y, h + p.x / 8.) * layerScale,
        vec2(dx.x + dx.z, dx.y + dx.x / 8.) * layerScale, vec2(dy.x + dy.z, dy.y + dy.x / 8.) * layerScale).g;
      // 地層の模様は横に 8 倍伸びているので、中ほどの距離では縞がそろって見える
      strata = mix(strata, .5, smoothstep(250., 700., dist) * mix(.35, .95, smoothstep(.4, .6, big.y)));
      vec3 stone = mix(vec3(.072, .066, .062), vec3(.162, .14, .12), smoothstep(.34, .66, strata + (fine.y - .5) * .25));
      stone = mix(stone, vec3(.15, .098, .062), smoothstep(.55, .8, broad.r) * .5);
      // 割れた岩の面は、粒の模様を急に切り替えて角を立てる
      stone *= (.6 + .8 * big.x) * (1. + (.48 * smoothstep(.3, .7, fine.x) - .24) * (1. - .6 * smoothstep(500., 1500., dist))) * (.9 + .2 * pebble.r * closeUp + .1 * (1. - closeUp));
      // ひび。線がつながると描いた線に見えるので、粒の模様で途切れさせる
      stone *= 1. - .35 * (1. - smoothstep(0., .05, abs(big.y - .5 + (fine.x - .5) * .12))) * smoothstep(.35, .65, fine.y) * near;
      // ゆるい所は、崩れた石が積もる
      stone = mix(stone, vec3(.17, .15, .128) * (.55 + .9 * pebble.g * closeUp + .45 * (1. - closeUp)) * (.7 + .6 * grain.g), smoothstep(.74, .86, sl));
      color = mix(color, stone, rock);
      bump = mix(bump, mix(bump, wall, steep) + vec3(grain.b - .5, 0., grain.a - .5) * .4 * (1. - steep), rock);
    }

    color = mix(color, white, snow);
    vec3 drift = vec3((broad.ba - .5) * .5 + (canopy.ba - .5) * .45 * near + (grain.ba - .5) * .2 * exp(-dist / 500.), 0.).xzy;
    bump = mix(bump, drift + wall * .15 * steep, cover);
  }

  // 海の底は、濡れた砂や風紋にしない
  float dry = smoothstep(-1.5, 0., h);
  float inland = h + (nz - .5) * 8. + (canopy.r - .5) * 5. + (grain.r - .5) * 6. + (pebble.r - .5) * 3. * closeUp;
  float turf = smoothstep(4.5, 10., inland);
  float tufts = smoothstep(2.5, 7., inland) * smoothstep(.55, .8, grain.g + (pebble.g - .5) * .7 * closeUp);
  float sandy = 1. - max(turf, tufts * .85);
  if (sandy > 0.) {
    vec3 shore = sand * (.86 + .28 * grain.g) * (.9 + .2 * canopy.g) * (1. + (pebble.r - .5) * .35 * closeUp);
    // 打ち上げられた物の筋。平らな所は高さがほとんど変わらず、しみに広がるので出さない。
    // 画素より細くなる遠さでは、幅を広げて薄める
    float blur = abs(dx.y) + abs(dy.y);
    float strandLine = (1. - smoothstep(.05, .35 + blur, abs(h - 2.4 - (canopy.g - .5) * 1.8))) * (.35 / (.35 + blur))
      * smoothstep(.42, .66, grain.r) * smoothstep(.001, .004, 1. - sl);
    shore = mix(shore, vec3(.10, .075, .045), strandLine * .7 * near);
    color = mix(color, mix(sand, shore, dry), sandy);
    vec3 ripples = vec3((grain.ba - .5) * .25 * exp(-dist / 500.) + (pebble.ba - .5) * .2 * closeUp, 0.).xzy;
    bump = mix(bump, ripples, sandy * dry);
  }

  float wet = (1. - smoothstep(.8, 1.5, h - (canopy.r - .5) * 1.4 - (grain.g - .5) * .6)) * dry * sandy;
  color *= mix(1., .48, wet);
  bump *= 1. - .8 * wet;
  color = mix(color, sand * .55, smoothstep(0., 40., -h));
  return Ground(color, normalize(n - bump), wet * smoothstep(-.4, .2, h));
}`;
