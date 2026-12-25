import * as THREE from 'three';
import type { CameraState } from '../sim/camera';
import { verticalFov } from './fov';
import { FULL_SCREEN_VERTEX, fullScreenTriangle, shader } from './material';

export interface View {
  scene: THREE.Scene;
  /** 写実の仮のトーンマッピングをかける */
  tonemap?: boolean;
  /** 描画の前の、カメラに合わせた更新や補助の描画 */
  prepare?(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera): void;
  /** シーンを描いた後の合成。深度を読める。返したテクスチャを画面へ転写する */
  composite?(
    renderer: THREE.WebGLRenderer,
    camera: THREE.PerspectiveCamera,
    source: THREE.WebGLRenderTarget,
  ): THREE.Texture;
}

function supportsClipControl() {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return false;
  const supported = gl.getExtension('EXT_clip_control') !== null;
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return supported;
}

export interface Framing {
  /** 映す範囲をずらす量 (CSS ピクセル)。正なら被写体は左や上へ寄る */
  offsetX: number;
  offsetY: number;
  zoom: number;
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
  });

  const transferUniforms = { source: { value: target.texture }, tonemap: { value: false } };
  const transfer = new THREE.Scene();
  transfer.add(
    fullScreenTriangle(
      shader({
        uniforms: transferUniforms,
        depthTest: false,
        depthWrite: false,
        vertexShader: FULL_SCREEN_VERTEX,
        fragmentShader: /* glsl */ `
          uniform sampler2D source;
          uniform bool tonemap;
          in vec2 vUv;
          out vec4 outColor;
          // TODO: トーンマッピングは画面全体の加工を作る段階で差し替える
          vec3 aces(vec3 x) { return (x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14); }
          void main() {
            vec3 c = texture(source, vUv).rgb;
            if (tonemap) c = aces(c * .72);
            c = pow(clamp(c, 0., 1.), vec3(1. / 2.2));
            if (!tonemap) c = mix(vec3(dot(c, vec3(.3, .6, .1))), c, 1.12);
            float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
            outColor = vec4(c + (dither - .5) / 255., 1);
          }`,
      }),
    ),
  );

  const camera = new THREE.PerspectiveCamera(50, 1, 2, 40000);
  const screenCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const { reversedDepthBuffer, logarithmicDepthBuffer } = renderer.capabilities;
  let size = { width: 1, height: 1 };
  let framing: Framing | null = null;
  const project = () => {
    const { width, height } = size;
    camera.zoom = framing?.zoom ?? 1;
    if (framing) camera.setViewOffset(width, height, framing.offsetX, framing.offsetY, width, height);
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
  };

  const gl = renderer.getContext() as WebGL2RenderingContext;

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
    maxTextureLayers: gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS) as number,
    depthMode: reversedDepthBuffer ? 'reversed' : logarithmicDepthBuffer ? 'logarithmic' : 'standard',
    resize(width: number, height: number, pixelRatio: number) {
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(width, height, false);
      target.setSize(Math.floor(width * pixelRatio), Math.floor(height * pixelRatio));
      camera.aspect = width / height;
      camera.fov = verticalFov(camera.aspect);
      size = { width, height };
      project();
    },
    /** 画面の一部がパネルで隠れるときに、残りの場所へ被写体を寄せる */
    setFraming(next: Framing | null) {
      framing = next;
      project();
    },
    render(view: View, state: CameraState) {
      aim(state);
      view.prepare?.(renderer, camera);
      // 深度の解決は、合成で深度を読む画風だけにする
      target.resolveDepthBuffer = view.composite !== undefined;
      renderer.setRenderTarget(target);
      renderer.render(view.scene, camera);
      transferUniforms.source.value = view.composite?.(renderer, camera, target) ?? target.texture;
      transferUniforms.tonemap.value = view.tonemap === true;
      renderer.setRenderTarget(null);
      renderer.render(transfer, screenCamera);
    },
  };
}
