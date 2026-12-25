import { STYLES, type StyleId } from '../render/style';
import { parseHour } from '../sim/time';

export function parseOptions(search: string) {
  const params = new URLSearchParams(search);
  const debug = params.has('debug');
  const number = (name: string) => {
    const text = debug ? params.get(name) : null;
    return text && Number.isFinite(Number(text)) ? Number(text) : null;
  };
  const at = debug ? params.get('at')?.split(',').map(Number) : undefined;
  const speed = number('speed');
  return {
    debug,
    style: STYLES[Number(params.get('style') ?? 0)] ?? ('pictureBook' as StyleId),
    hour: debug ? parseHour(params.get('time') ?? '') : null,
    speed: speed !== null && speed >= 0 ? speed : null,
    /** 開始位置 (x, 高さ, z) と向き */
    at: at?.length === 3 && at.every(Number.isFinite) ? { x: at[0]!, y: at[1]!, z: at[2]! } : null,
    yaw: number('yaw'),
    pitch: number('pitch'),
  };
}
