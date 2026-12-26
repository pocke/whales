/** 水面より下の体に深度を書く面の高さの下限 (m) */
export const SEE_THROUGH_LEVEL = 0.65;

/** 水面より下の体に深度を書く面の高さ。絵本の仕上げも、この高さの画素を海面と区別するのに使う */
export const SEE_THROUGH_HEIGHT = /* glsl */ `
float seeThroughLevel(float reach, float cameraHeight, float water) {
  // 波の一番高い所より上に置かないと、波の山に隠れる。カメラが低いときは、その少し下
  return max(min(max(reach, ${SEE_THROUGH_LEVEL}), cameraHeight - .05), water + .02);
}`;

/**
 * 海面は不透明に描くので、水面のすぐ下の体は、水面の深度を書いて海の手前に出し、水の色を重ねる。
 * applyFog の前に呼んで、返った位置で霧を掛ける。呼ぶ main は、どの画素でも先に #include <logdepthbuf_fragment> をしておく
 */
export const SEE_THROUGH = /* glsl */ `
uniform mat4 projectionMatrix;
${SEE_THROUGH_HEIGHT}
vec3 seeThroughSurface(vec3 p, inout vec3 color) {
  vec3 shown = p;
  float level = seeThroughLevel(waveReach, cameraPosition.y, waterLevel);
  // 水面より少し上の体も波の山に隠れるので、同じように手前へ出す
  if (p.y < level && !underwaterPixel(p)) {
    vec3 ray = p - cameraPosition;
    if (cameraPosition.y > level) shown = cameraPosition + ray * ((level - cameraPosition.y) / ray.y);
    else shown.y = waterLevel;
    float seen = exp(min(p.y, 0.) * .11);
    vec3 water = mix(waterDeep, waterMid, .7) * waterLight();
    float grazing = 1. - clamp(-normalize(ray).y * 2.5, 0., 1.);
    color = mix(color, mix(water, color * vec3(.6, .9, 1.), seen * (1. - .6 * grazing)), 1. - smoothstep(-.35, .15, p.y));
  }
#ifndef USE_LOGARITHMIC_DEPTH_BUFFER
  // gl_FragCoord.z をそのまま書くと、反転深度の WSL の GPU で体が消えるので、位置から求め直す
  vec4 clip = projectionMatrix * viewMatrix * vec4(shown, 1.);
#ifdef USE_REVERSED_DEPTH_BUFFER
  gl_FragDepth = clip.z / clip.w;
#else
  gl_FragDepth = clip.z / clip.w * .5 + .5;
#endif
#else
  // 対数深度では、include した logdepthbuf_fragment が書いた値を、水面を通すときだけ置き換える
  if (shown != p) gl_FragDepth = log2(1. + (projectionMatrix * viewMatrix * vec4(shown, 1.)).w) * logDepthBufFC * .5;
#endif
  return shown;
}`;
