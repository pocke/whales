import * as THREE from 'three';

/** 一周 columns 個、根元から先へ rows 段の帯を、layers 枚重ねる */
export function ringGrid(columns: number, rows: number, layers: number) {
  const grid: number[] = [];
  const indices: number[] = [];
  for (let layer = 0; layer < layers; layer++) {
    const base = grid.length / 3;
    for (let row = 0; row <= rows; row++) for (let i = 0; i <= columns; i++) grid.push(i / columns, row / rows, layer);
    for (let row = 0; row < rows; row++) {
      for (let i = 0; i < columns; i++) {
        const at = base + row * (columns + 1) + i;
        const up = at + columns + 1;
        indices.push(at, at + 1, up + 1, at, up + 1, up);
      }
    }
  }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(grid.length), 3));
  geometry.setAttribute('grid', new THREE.Float32BufferAttribute(grid, 3));
  geometry.setIndex(indices);
  return geometry;
}

/** count 枚の四角。corner は四隅、particle は何枚目か */
export function particleGeometry(count: number) {
  const corners = new Float32Array(count * 8);
  const particles = new Float32Array(count * 4);
  const indices: number[] = [];
  for (let i = 0; i < count; i++) {
    corners.set([-1, -1, 1, -1, 1, 1, -1, 1], i * 8);
    particles.fill(i, i * 4, i * 4 + 4);
    indices.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
  }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 12), 3));
  geometry.setAttribute('corner', new THREE.BufferAttribute(corners, 2));
  geometry.setAttribute('particle', new THREE.BufferAttribute(particles, 1));
  geometry.setIndex(indices);
  return geometry;
}

/** vec4 の属性を詰めるインスタンスの入れ物 */
export function instances(geometry: THREE.InstancedBufferGeometry, names: string[], capacity: number) {
  const stride = names.length * 4;
  const array = new Float32Array(capacity * stride);
  const buffer = new THREE.InstancedInterleavedBuffer(array, stride).setUsage(THREE.DynamicDrawUsage);
  names.forEach((name, i) => geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(buffer, 4, i * 4)));
  return { array, buffer };
}

/** 使っている数だけを描いて GPU へ送り直す。0 なら描かない */
export function show(mesh: THREE.Mesh, geometry: THREE.InstancedBufferGeometry, buffer: THREE.InstancedInterleavedBuffer, count: number) {
  geometry.instanceCount = count;
  mesh.visible = count > 0;
  if (count > 0) buffer.needsUpdate = true;
}

/** 切り替えの前にシェーダーを作るための、1 個だけ描く複製 */
export const warmUpSamples = (meshes: THREE.Mesh[]) =>
  meshes.map((mesh) => {
    const sample = mesh.geometry.clone() as THREE.InstancedBufferGeometry;
    sample.instanceCount = 1;
    const target = new THREE.Mesh(sample, mesh.material);
    target.frustumCulled = false;
    return target;
  });
