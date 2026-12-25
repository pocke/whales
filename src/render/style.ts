export const STYLES = ['pictureBook', 'lowPoly', 'watercolor', 'realistic'] as const;
export type StyleId = (typeof STYLES)[number];

/** シェーダーでは STYLE の値で分岐する (0: 絵本, 1: ローポリ, 2: 水彩, 3: 写実) */
export const styleDefines = (style: StyleId) => ({ STYLE: STYLES.indexOf(style) });
