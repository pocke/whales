import * as THREE from 'three';
import type { CullView } from '../sim/viewCull';

/** object の中の座標で表した、camera の視界。object は平行移動だけのもの。どちらの行列も新しくしてから呼ぶ */
export function createCullViewReader() {
  const frustum = new THREE.Frustum();
  const projection = new THREE.Matrix4();
  const eye = new THREE.Vector3();
  const ahead = new THREE.Vector3();
  const up = new THREE.Vector3();
  return (camera: THREE.PerspectiveCamera, object: THREE.Object3D): CullView => {
    projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(object.matrixWorld);
    frustum.setFromProjectionMatrix(projection, camera.coordinateSystem, camera.reversedDepth);
    // 左右と上下の面だけを使う。手前と奥は、描く側が物を置く範囲で決まっている
    const planes = frustum.planes.slice(0, 4).map((p) => ({ x: p.normal.x, y: p.normal.y, z: p.normal.z, w: p.constant }));
    eye.setFromMatrixPosition(camera.matrixWorld).sub(object.position);
    camera.getWorldDirection(ahead);
    up.setFromMatrixColumn(camera.matrixWorld, 1);
    const [e0, , , , , e5, , , e8, e9] = camera.projectionMatrix.elements;
    return { planes, eye, ahead, up, lens: [e0!, e5!, e8!, e9!] };
  };
}
