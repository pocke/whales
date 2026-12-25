import { STYLES, type StyleId } from '../render/style';

export function parseOptions(search: string) {
  const params = new URLSearchParams(search);
  return {
    style: STYLES[Number(params.get('style') ?? 0)] ?? ('pictureBook' as StyleId),
  };
}
