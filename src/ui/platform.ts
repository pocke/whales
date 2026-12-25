/** iPhone と iPad。iPadOS の Safari は既定で Mac を名乗るので、指で触れる点の数で見分ける */
export function isAppleTouchDevice({ userAgent, maxTouchPoints }: { userAgent: string; maxTouchPoints: number }) {
  return /iPad|iPhone|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
}
