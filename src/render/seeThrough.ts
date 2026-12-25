/**
 * 海面は不透明に描くので、水面のすぐ下の体は、水面の深度を書いて海の手前に出し、水の色を重ねる。
 * 呼ぶ main は、どの画素でも先に #include <logdepthbuf_fragment> をしておく
 */
export const SEE_THROUGH = /* glsl */ `
uniform mat4 projectionMatrix;
void seeThroughSurface(vec3 p, inout vec3 color) {
  // 波の一番高い所より上に置かないと、波の山に隠れる
  const float level = 1.2;
  vec3 shown = p;
  if (p.y < 0. && cameraPosition.y > level && !underwaterPixel(p)) {
    vec3 ray = p - cameraPosition;
    shown = cameraPosition + ray * ((level - cameraPosition.y) / ray.y);
    float seen = exp(p.y * .11);
    vec3 water = mix(waterDeep, waterMid, .7) * waterLight();
    float grazing = 1. - clamp(-normalize(ray).y * 2.5, 0., 1.);
    color = mix(water, color * vec3(.6, .9, 1.), seen * (1. - .6 * grazing));
    color = applyFog(color, shown);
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
}`;
