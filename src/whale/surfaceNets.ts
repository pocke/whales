export type Sdf = (x: number, y: number, z: number) => number;

export interface MeshData {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
}

export interface SurfaceNetsOptions {
  /** 表面から離れたブロックは中心の値だけを調べる。距離の見積もりが大きく外れない sdf に使う */
  skipFar?: boolean;
  /** sdf が z の符号に依らず、min と max が z について対称なとき、片側だけを調べる */
  mirrorZ?: boolean;
}

const BLOCK = 4;

function sample(sdf: Sdf, min: number[], counts: number[], cell: number, options: SurfaceNetsOptions) {
  const [nx, ny, nz] = counts;
  const values = new Float32Array(nx * ny * nz);
  const first = options.mirrorZ ? Math.floor(nz / 2) : 0;
  const size = options.skipFar ? BLOCK : 1;
  const reach = (((size - 1) / 2) * Math.sqrt(3) + 1) * cell * 1.3;
  for (let k0 = first; k0 < nz; k0 += size) {
    const k1 = Math.min(nz, k0 + size);
    for (let j0 = 0; j0 < ny; j0 += size) {
      const j1 = Math.min(ny, j0 + size);
      for (let i0 = 0; i0 < nx; i0 += size) {
        const i1 = Math.min(nx, i0 + size);
        let far: number | undefined;
        if (size > 1) {
          const centre = [i0 + i1, j0 + j1, k0 + k1].map((sum, a) => min[a] + ((sum - 1) / 2) * cell);
          const d = sdf(centre[0], centre[1], centre[2]);
          if (Math.abs(d) > reach) far = d;
        }
        for (let k = k0; k < k1; k++) {
          for (let j = j0; j < j1; j++) {
            for (let i = i0; i < i1; i++) {
              values[i + nx * (j + ny * k)] = far ?? sdf(min[0] + i * cell, min[1] + j * cell, min[2] + k * cell);
            }
          }
        }
      }
    }
  }
  for (let k = 0; k < first; k++) values.copyWithin(nx * ny * k, nx * ny * (nz - 1 - k), nx * ny * (nz - k));
  return values;
}

/** 距離関数の 0 等値面を三角形メッシュにする。面は min..max の内側に収まっている必要がある */
export function surfaceNets(
  sdf: Sdf,
  min: number[],
  max: number[],
  cell: number,
  options: SurfaceNetsOptions = {},
): MeshData {
  const counts = [0, 1, 2].map((a) => Math.ceil((max[a] - min[a]) / cell - 1e-6) + 1);
  const [nx, ny, nz] = counts;
  const values = sample(sdf, min, counts, cell, options);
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
  const gradient = (x: number, y: number, z: number, e: number) => [
    (sdf(x + e, y, z) - sdf(x - e, y, z)) / (2 * e),
    (sdf(x, y + e, z) - sdf(x, y - e, z)) / (2 * e),
    (sdf(x, y, z + e) - sdf(x, y, z - e)) / (2 * e),
  ];
  for (let p = 0; p < positions.length; p += 3) {
    let [x, y, z] = [positions[p], positions[p + 1], positions[p + 2]];
    // 稜線の上の近似のままだと薄い縁がのこぎり状になるので、表面へ寄せる
    for (let step = 0; step < 2; step++) {
      const d = sdf(x, y, z);
      // たいていの頂点は 1 回目の時点で表面に十分近い
      if (Math.abs(d) < cell * 0.03) break;
      const e = cell * 0.1;
      const a = (sdf(x + e, y, z) - d) / e;
      const b = (sdf(x, y + e, z) - d) / e;
      // 左右対称の形では、z の差分も中心面から外へ向けて取らないとメッシュが非対称になる
      const ez = z < 0 ? -e : e;
      const c = Math.abs(z) < 1e-9 ? 0 : (sdf(x, y, z + ez) - d) / ez;
      const square = a * a + b * b + c * c;
      if (square < 1e-12) break;
      const k = Math.min(Math.abs(d) / square, (cell * 0.1) / Math.sqrt(square)) * Math.sign(d);
      x -= a * k;
      y -= b * k;
      z -= c * k;
    }
    positions[p] = x;
    positions[p + 1] = y;
    positions[p + 2] = z;
    const [a, b, c] = gradient(x, y, z, cell * 0.4);
    const length = Math.hypot(a, b, c) || 1;
    normals.set([a / length, b / length, c / length], p);
  }
  return { positions: new Float32Array(positions), normals, indices: new Uint32Array(indices) };
}
