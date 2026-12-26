// 描画で使う、雲の配置を格子に焼いたデータ
import { cloudsNear, placedPuff, puffScale, PUFF_SQUASH, type CloudField } from './clouds';
import { clamp, smoothstep } from './math';

/** カメラから水平に start より遠い雲は薄れ、end で見えなくなる */
export const CLOUD_FADE = { start: 9000, end: 11_500 };
/** この距離ぶん動いたら地図を焼き直す。範囲の半分は CLOUD_FADE.end + この距離より大きくする */
export const REBUILD_DISTANCE = 1500;
export const VOLUME = { columns: 256, layers: 40, size: 28_000, bottom: 400, top: 2350 };
/** 雲の無い所を一気に進むための、水平方向の距離の地図 */
export const SKIP = { texels: 128, max: 1500 };
/** 影の地図の範囲。地面の点から太陽の側へ最大 4km ずれた所を引くので、VOLUME より広い */
export const SHADOW = { size: 34_560, texels: 256 };
/** 雲の表面までの距離を 1 バイトに詰める範囲 (m) */
export const DISTANCE_RANGE = { min: -60, max: 200 };
/** 球どうしのつなぎ目をなめらかにする幅 (m) */
const BLEND = 60;

const span = DISTANCE_RANGE.max - DISTANCE_RANGE.min;
export const decodeDistance = (byte: number) => (byte / 255) * span + DISTANCE_RANGE.min;

/** 中心からこれより遠い雲は、描く範囲に入らないので焼かない */
const VOLUME_RADIUS = 16_000;

/**
 * クジラが足した雲の輪は、ノイズで削れて消えるので、この長さ (m) だけ太く焼く。
 * 球がこれより小さい雲 (吐いた細い雲) は、細く見せるものなので太らせない
 */
const RING = { minPuff: 8, swell: 20 };

/** (centerX, centerZ) の周りの、雲の表面までの距離。並びは x, 高さ, z の順に速く変わる */
export function distanceVolume(field: CloudField, centerX: number, centerZ: number): Uint8Array<ArrayBuffer> {
  const { columns, layers, size, bottom, top } = VOLUME;
  const texel = size / columns;
  const layer = (top - bottom) / layers;
  const left = centerX - size / 2;
  const back = centerZ - size / 2;
  const distances = new Float32Array(columns * layers * columns).fill(DISTANCE_RANGE.max);
  const reach = DISTANCE_RANGE.max;
  const puffs = cloudsNear(field, centerX, centerZ, VOLUME_RADIUS).flatMap(({ cloud, strength }) => {
    const added = field.added.includes(cloud);
    return cloud.puffs.map((puff) => {
      const placed = placedPuff(cloud, puff, strength);
      const swell = added && puff.radius >= RING.minPuff ? RING.swell * puffScale(strength) : 0;
      return { ...placed, radius: placed.radius + swell, base: cloud.base };
    });
  });

  for (const { x: px, y, z: pz, radius, base } of puffs) {
    const x = px - left;
    const z = pz - back;
    const extent = radius + reach;
    const i0 = Math.max(0, Math.floor((x - extent) / texel));
    const i1 = Math.min(columns - 1, Math.ceil((x + extent) / texel));
    const k0 = Math.max(0, Math.floor((z - extent) / texel));
    const k1 = Math.min(columns - 1, Math.ceil((z + extent) / texel));
    const j0 = Math.max(0, Math.floor((y - extent - bottom) / layer));
    const j1 = Math.min(layers - 1, Math.ceil((y + extent - bottom) / layer));
    for (let k = k0; k <= k1; k++) {
      const dz = (k + 0.5) * texel - z;
      for (let j = j0; j <= j1; j++) {
        const height = bottom + (j + 0.5) * layer;
        const dy = (height - y) / PUFF_SQUASH;
        const under = base - height;
        const off = dy * dy + dz * dz;
        const row = (k * layers + j) * columns;
        for (let i = i0; i <= i1; i++) {
          const dx = (i + 0.5) * texel - x;
          const squared = dx * dx + off;
          const current = distances[row + i]!;
          // この球では値が変わらないほど遠いなら、平方根を計算せずに飛ばす
          const limit = radius + current + BLEND;
          if (limit <= 0 || squared >= limit * limit || under >= current + BLEND) continue;
          const distance = Math.max(Math.sqrt(squared) - radius, under);
          const h = Math.max(BLEND - Math.abs(current - distance), 0) / BLEND;
          distances[row + i] = Math.min(current, distance) - h * h * BLEND * 0.25;
        }
      }
    }
  }

  const data = new Uint8Array(distances.length);
  const factor = 255 / span;
  for (let i = 0; i < data.length; i++) {
    const value = (distances[i]! - DISTANCE_RANGE.min) * factor;
    data[i] = value <= 0 ? 0 : value >= 255 ? 255 : (value + 0.5) | 0;
  }
  return data;
}

export const decodeSkip = (byte: number) => (byte / 255) * SKIP.max;

/** 水平方向に一番近い雲の表面までの距離。VOLUME と同じ範囲を覆う */
export function skipMap(field: CloudField, centerX: number, centerZ: number): Uint8Array<ArrayBuffer> {
  const { texels, max } = SKIP;
  const texel = VOLUME.size / texels;
  const left = centerX - VOLUME.size / 2;
  const back = centerZ - VOLUME.size / 2;
  const data = new Uint8Array(texels * texels).fill(255);
  for (const { cloud, strength } of cloudsNear(field, centerX, centerZ, VOLUME_RADIUS)) {
    for (const puff of cloud.puffs) {
      const { x: px, z: pz, radius } = placedPuff(cloud, puff, strength);
      const x = px - left;
      const z = pz - back;
      const extent = radius + max;
      const i1 = Math.min(texels - 1, Math.ceil((x + extent) / texel));
      const k1 = Math.min(texels - 1, Math.ceil((z + extent) / texel));
      for (let k = Math.max(0, Math.floor((z - extent) / texel)); k <= k1; k++) {
        for (let i = Math.max(0, Math.floor((x - extent) / texel)); i <= i1; i++) {
          const distance = Math.hypot((i + 0.5) * texel - x, (k + 0.5) * texel - z) - radius;
          const value = Math.max(0, Math.floor((distance / max) * 255));
          if (value < data[k * texels + i]!) data[k * texels + i] = value;
        }
      }
    }
  }
  return data;
}

/** レイマーチングが読むノイズの繰り返しの周期 (m)。shape はずらす量の折り返しを兼ねるので、他はその約数にする */
export const NOISE_PERIOD = { shape: 1280, puff: 640, detail: 256 };

export const decodeBase = (byte: number) => (byte / 255) * (VOLUME.top - VOLUME.bottom) + VOLUME.bottom;

/** 雲からこの距離 (m) までは、重なる雲のうち低い方の底を持つ */
const BASE_OVERLAP = 350;
/** 線形補間で、雲の端が底の無いテクセルと混ざらない幅 */
const BASE_REACH = 600;

/** 一番近い雲の、平らな底の高度。skipMap と同じ並びで、雲の無い所は VOLUME.bottom */
export function baseMap(field: CloudField, centerX: number, centerZ: number): Uint8Array<ArrayBuffer> {
  const { texels } = SKIP;
  const texel = VOLUME.size / texels;
  const left = centerX - VOLUME.size / 2;
  const back = centerZ - VOLUME.size / 2;
  const data = new Uint8Array(texels * texels);
  const nearest = new Float32Array(texels * texels).fill(Infinity);
  for (const { cloud, strength } of cloudsNear(field, centerX, centerZ, VOLUME_RADIUS)) {
    const byte = Math.round(clamp((cloud.base - VOLUME.bottom) / (VOLUME.top - VOLUME.bottom), 0, 1) * 255);
    for (const puff of cloud.puffs) {
      const { x: px, z: pz, radius } = placedPuff(cloud, puff, strength);
      const x = px - left;
      const z = pz - back;
      const extent = radius + BASE_REACH;
      const i1 = Math.min(texels - 1, Math.ceil((x + extent) / texel));
      const k1 = Math.min(texels - 1, Math.ceil((z + extent) / texel));
      for (let k = Math.max(0, Math.floor((z - extent) / texel)); k <= k1; k++) {
        for (let i = Math.max(0, Math.floor((x - extent) / texel)); i <= i1; i++) {
          const distance = Math.max(BASE_OVERLAP, Math.hypot((i + 0.5) * texel - x, (k + 0.5) * texel - z) - radius);
          const o = k * texels + i;
          if (distance < nearest[o]! || (distance === nearest[o] && byte < data[o]!)) {
            nearest[o] = distance;
            data[o] = byte;
          }
        }
      }
    }
  }
  return data;
}

/** 一番大きい球の半径がこれ以上の雲は、ノイズの凹凸を全部乗せる。それより小さい雲は半径に比例して弱める */
export const FULL_PUFF = 110;
/** 雲の大きさを持つ格子。VOLUME と同じ範囲を粗く覆う */
export const BULK = { columns: 128, layers: 20 };
/** 表面からこの距離までの点が、その雲の大きさを持つ */
const BULK_REACH = 450;

/**
 * 一番近い雲の大きさ (FULL_PUFF に対する比)。並びは distanceVolume と同じで、近くに雲の無い所は 1。
 * 低い大きな雲の上に小さな雲が浮かぶことがあるので、真上から見た地図ではなく高さごとに持つ
 */
export function bulkVolume(field: CloudField, centerX: number, centerZ: number): Uint8Array<ArrayBuffer> {
  const { columns, layers } = BULK;
  const texel = VOLUME.size / columns;
  const layer = (VOLUME.top - VOLUME.bottom) / layers;
  const left = centerX - VOLUME.size / 2;
  const back = centerZ - VOLUME.size / 2;
  const data = new Uint8Array(columns * layers * columns).fill(255);
  const nearest = new Float32Array(data.length).fill(BULK_REACH);
  for (const { cloud, strength } of cloudsNear(field, centerX, centerZ, VOLUME_RADIUS)) {
    const puffs = cloud.puffs.map((puff) => placedPuff(cloud, puff, strength));
    // クジラが足した雲 (雲の輪など) は升目より小さくても、薄くすると見えなくなる
    const largest = field.added.includes(cloud) ? FULL_PUFF : Math.max(...puffs.map((puff) => puff.radius));
    const bulk = Math.round(clamp(largest / FULL_PUFF, 0, 1) * 255);
    for (const { x: px, y, z: pz, radius } of puffs) {
      const x = px - left;
      const z = pz - back;
      const extent = radius + BULK_REACH;
      const i0 = Math.max(0, Math.floor((x - extent) / texel));
      const i1 = Math.min(columns - 1, Math.ceil((x + extent) / texel));
      const k1 = Math.min(columns - 1, Math.ceil((z + extent) / texel));
      const j0 = Math.max(0, Math.floor((y - extent - VOLUME.bottom) / layer));
      const j1 = Math.min(layers - 1, Math.ceil((y + extent - VOLUME.bottom) / layer));
      for (let k = Math.max(0, Math.floor((z - extent) / texel)); k <= k1; k++) {
        const dz = (k + 0.5) * texel - z;
        for (let j = j0; j <= j1; j++) {
          const dy = (VOLUME.bottom + (j + 0.5) * layer - y) / PUFF_SQUASH;
          for (let i = i0; i <= i1; i++) {
            const dx = (i + 0.5) * texel - x;
            const outside = Math.max(0, Math.sqrt(dx * dx + dy * dy + dz * dz) - radius);
            const o = (k * layers + j) * columns + i;
            if (outside < nearest[o]! || (outside === nearest[o] && bulk > data[o]!)) {
              nearest[o] = outside;
              data[o] = bulk;
            }
          }
        }
      }
    }
  }
  return data;
}

/** 真上から見た雲の濃さ。端の 1 列は、範囲の外を影にしないように 0 のままにする */
export function shadowMap(
  field: CloudField,
  centerX: number,
  centerZ: number,
  size: number,
  texels: number,
): Uint8Array<ArrayBuffer> {
  const data = new Uint8Array(texels * texels);
  const texel = size / texels;
  const left = centerX - size / 2;
  const back = centerZ - size / 2;
  for (const { cloud, strength } of cloudsNear(field, centerX, centerZ, size * 0.71)) {
    for (const puff of cloud.puffs) {
      const placed = placedPuff(cloud, puff, strength);
      const radius = placed.radius * 1.15;
      const x = placed.x - left;
      const z = placed.z - back;
      const i1 = Math.min(texels - 2, Math.ceil((x + radius) / texel));
      const k1 = Math.min(texels - 2, Math.ceil((z + radius) / texel));
      for (let k = Math.max(1, Math.floor((z - radius) / texel)); k <= k1; k++) {
        for (let i = Math.max(1, Math.floor((x - radius) / texel)); i <= i1; i++) {
          const distance = Math.hypot((i + 0.5) * texel - x, (k + 0.5) * texel - z);
          const value = 255 * smoothstep((radius - distance) / (radius * 0.6));
          if (value > data[k * texels + i]!) data[k * texels + i] = value;
        }
      }
    }
  }
  return data;
}

/** 格子を作り直すかどうか。中心から distance より離れたときと、雲の中身が変わったとき */
export function createRebuildCheck(distance: number, minInterval = 0.25) {
  let last: { x: number; z: number; revision: number; at: number } | null = null;
  return (x: number, z: number, revision: number, seconds: number) => {
    if (last && Math.hypot(x - last.x, z - last.z) <= distance) {
      // 消えかけの雲は毎フレーム中身が変わるので、作り直しの間隔を空ける
      if (revision === last.revision || seconds - last.at < minInterval) return false;
    }
    last = { x, z, revision, at: seconds };
    return true;
  };
}

/** 焼くたびに標本の位置がずれると影の形が変わるので、中心はテクセルの倍数に置く */
export const snapShadowCenter = (value: number) => {
  const texel = SHADOW.size / SHADOW.texels;
  return Math.round(value / texel) * texel;
};
