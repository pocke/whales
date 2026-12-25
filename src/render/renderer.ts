import * as THREE from 'three';
import type { CameraState } from '../sim/camera';
import { fullScreenTriangle, shader } from './material';

function supportsClipControl() {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return false;
  const supported = gl.getExtension('EXT_clip_control') !== null;
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return supported;
}

export function createRenderer(canvas: HTMLCanvasElement) {
  // 反転深度には EXT_clip_control が要る。無いブラウザは対数深度で遠景の分解能を確保する
  const reversed = supportsClipControl();
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    reversedDepthBuffer: reversed,
    logarithmicDepthBuffer: !reversed,
    powerPreference: 'high-performance',
  });
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;

  const target = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    samples: 4,
    depthTexture: new THREE.DepthTexture(1, 1, THREE.FloatType),
    // 深度を読む画面効果が無いので、マルチサンプルの深度の解決を省く
    resolveDepthBuffer: false,
  });

  const transfer = new THREE.Scene();
  transfer.add(
    fullScreenTriangle(
      shader({
        uniforms: { source: { value: target.texture } },
        depthTest: false,
        depthWrite: false,
        vertexShader: /* glsl */ `
          out vec2 vUv;
          void main() {
            vUv = position.xy * .5 + .5;
            gl_Position = vec4(position.xy, 0., 1.);
          }`,
        fragmentShader: /* glsl */ `
          uniform sampler2D source;
          in vec2 vUv;
          out vec4 outColor;
          void main() {
            vec3 c = pow(clamp(texture(source, vUv).rgb, 0., 1.), vec3(1. / 2.2));
            c = mix(vec3(dot(c, vec3(.3, .6, .1))), c, 1.12);
            float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
            outColor = vec4(c + (dither - .5) / 255., 1);
          }`,
      }),
    ),
  );

  const camera = new THREE.PerspectiveCamera(50, 1, 2, 40000);
  const screenCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const { reversedDepthBuffer, logarithmicDepthBuffer } = renderer.capabilities;

  const aim = (view: CameraState) => {
    camera.position.set(view.position.x, view.position.y, view.position.z);
    camera.lookAt(view.target.x, view.target.y, view.target.z);
    camera.updateMatrixWorld();
    return camera;
  };

  return {
    /** 描く前に視界を調べるためのカメラ */
    aim,
    /**
     * シェーダーを先に用意する。compileAsync だけでは最初の描画で数十〜百数十 ms 止まるドライバーがあるので、一度描く。
     * コンパイル結果は出力先で変わるので、描くときと同じ出力先を指定する
     */
    async warmUp(object: THREE.Object3D) {
      renderer.setRenderTarget(target);
      const compiled = renderer.compileAsync(object, camera);
      renderer.setRenderTarget(null);
      await compiled;
      renderer.setRenderTarget(target);
      renderer.render(object, camera);
      renderer.setRenderTarget(null);
    },
    depthMode: reversedDepthBuffer ? 'reversed' : logarithmicDepthBuffer ? 'logarithmic' : 'standard',
    resize(width: number, height: number, pixelRatio: number) {
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(width, height, false);
      target.setSize(Math.floor(width * pixelRatio), Math.floor(height * pixelRatio));
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    },
    render(scene: THREE.Scene, view: CameraState) {
      aim(view);
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      renderer.render(transfer, screenCamera);
    },
  };
}
