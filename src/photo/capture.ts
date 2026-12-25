/** 画面の画素の scale 倍で描くときの pixelRatio。端末が作れる大きさに収める */
export function capturePixelRatio(
  width: number,
  height: number,
  devicePixelRatio: number,
  scale: number,
  maxSide: number,
  maxPixels: number,
): number {
  return Math.min(devicePixelRatio * scale, maxSide / width, maxSide / height, Math.sqrt(maxPixels / (width * height)));
}

export function photoFileName(date: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  const day = `${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}`;
  return `whales-${day}-${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}.png`;
}
