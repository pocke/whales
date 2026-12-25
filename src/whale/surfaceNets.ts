export type Sdf = (x: number, y: number, z: number) => number;

export interface MeshData {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
}

/** 距離関数の 0 等値面を三角形メッシュにする。面は min..max の内側に収まっている必要がある */
export function surfaceNets(sdf: Sdf, min: number[], max: number[], cell: number): MeshData {
  const [nx, ny, nz] = [0, 1, 2].map((a) => Math.ceil((max[a] - min[a]) / cell) + 1);
  const values = new Float32Array(nx * ny * nz);
  for (let k = 0, o = 0; k < nz; k++) {
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) values[o++] = sdf(min[0] + i * cell, min[1] + j * cell, min[2] + k * cell);
    }
  }
  const strideY = nx;
  const strideZ = nx * ny;
  const corner = [0, 1, strideY, strideY + 1, strideZ, strideZ + 1, strideZ + strideY, strideZ + strideY + 1];
  const edges = [
    [0, 1], [2, 3], [4, 5], [6, 7],
    [0, 2], [1, 3], [4, 6], [5, 7],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];
  const vertexOf = new Int32Array(values.length).fill(-1);
  const positions: number[] = [];
  const v = new Float64Array(8);
  for (let k = 0; k < nz - 1; k++) {
    for (let j = 0; j < ny - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        const base = i + strideY * j + strideZ * k;
        let inside = 0;
        for (let c = 0; c < 8; c++) {
          v[c] = values[base + corner[c]];
          if (v[c] < 0) inside++;
        }
        if (inside === 0 || inside === 8) continue;
        let count = 0;
        let x = 0;
        let y = 0;
        let z = 0;
        for (const [a, b] of edges) {
          if (v[a] < 0 === v[b] < 0) continue;
          const t = v[a] / (v[a] - v[b]);
          x += (a & 1) + ((b & 1) - (a & 1)) * t;
          y += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t;
          z += (a >> 2) + ((b >> 2) - (a >> 2)) * t;
          count++;
        }
        vertexOf[base] = positions.length / 3;
        positions.push(min[0] + (i + x / count) * cell, min[1] + (j + y / count) * cell, min[2] + (k + z / count) * cell);
      }
    }
  }

  const indices: number[] = [];
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (flip) indices.push(a, c, b, a, d, c);
    else indices.push(a, b, c, a, c, d);
  };
  for (let k = 1; k < nz - 1; k++) {
    for (let j = 1; j < ny - 1; j++) {
      for (let i = 1; i < nx - 1; i++) {
        const o = i + strideY * j + strideZ * k;
        const s = values[o] < 0;
        const at = (dx: number, dy: number, dz: number) => vertexOf[o + dx + strideY * dy + strideZ * dz];
        if (s !== values[o + 1] < 0) quad(at(0, -1, -1), at(0, 0, -1), at(0, 0, 0), at(0, -1, 0), !s);
        if (s !== values[o + strideY] < 0) quad(at(-1, 0, -1), at(-1, 0, 0), at(0, 0, 0), at(0, 0, -1), !s);
        if (s !== values[o + strideZ] < 0) quad(at(-1, -1, 0), at(0, -1, 0), at(0, 0, 0), at(-1, 0, 0), !s);
      }
    }
  }

  const normals = new Float32Array(positions.length);
  const e = 0.03;
  for (let p = 0; p < positions.length; p += 3) {
    const [x, y, z] = [positions[p], positions[p + 1], positions[p + 2]];
    const a = sdf(x + e, y, z) - sdf(x - e, y, z);
    const b = sdf(x, y + e, z) - sdf(x, y - e, z);
    const c = sdf(x, y, z + e) - sdf(x, y, z - e);
    const length = Math.hypot(a, b, c) || 1;
    normals.set([a / length, b / length, c / length], p);
  }
  return { positions: new Float32Array(positions), normals, indices: new Uint32Array(indices) };
}
