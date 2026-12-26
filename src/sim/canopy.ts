/** 樹冠の影の地図の 1 辺のますの数と、1 ますの長さ (m) */
export const CANOPY_SIZE = 512;
export const CANOPY_TEXEL = 2;

/** 地図の角からの位置 (x, z) に、半径 radius の樹冠を描く。重なる所は濃い方を残す */
export function splatCanopy(map: Uint8Array, x: number, z: number, radius: number) {
  const reach = radius + CANOPY_TEXEL;
  const lowX = Math.max(0, Math.floor((x - reach) / CANOPY_TEXEL));
  const highX = Math.min(CANOPY_SIZE - 1, Math.floor((x + reach) / CANOPY_TEXEL));
  const lowZ = Math.max(0, Math.floor((z - reach) / CANOPY_TEXEL));
  const highZ = Math.min(CANOPY_SIZE - 1, Math.floor((z + reach) / CANOPY_TEXEL));
  for (let j = lowZ; j <= highZ; j++) {
    for (let i = lowX; i <= highX; i++) {
      const dx = (i + 0.5) * CANOPY_TEXEL - x;
      const dz = (j + 0.5) * CANOPY_TEXEL - z;
      const apart = Math.sqrt(dx * dx + dz * dz);
      const value = Math.round(255 * Math.min(1, Math.max(0, (radius + CANOPY_TEXEL / 2 - apart) / CANOPY_TEXEL)));
      const at = j * CANOPY_SIZE + i;
      if (value > map[at]!) map[at] = value;
    }
  }
}
