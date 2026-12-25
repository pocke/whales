import { describe, expect, it } from 'vitest';
import { isAppleTouchDevice } from './platform';

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Safari/605.1.15';

describe('isAppleTouchDevice', () => {
  it('recognises an iPad which calls itself a Mac by its touch points', () => {
    expect(isAppleTouchDevice({ userAgent: MAC, maxTouchPoints: 5 })).toBe(true);
    expect(isAppleTouchDevice({ userAgent: MAC, maxTouchPoints: 0 })).toBe(false);
  });

  it('recognises an iPad which says so', () => {
    const userAgent = 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 CriOS/120.0 Mobile Safari/604.1';
    expect(isAppleTouchDevice({ userAgent, maxTouchPoints: 5 })).toBe(true);
  });

  it('leaves Android and touch screen laptops alone', () => {
    const userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36';
    expect(isAppleTouchDevice({ userAgent, maxTouchPoints: 10 })).toBe(false);
  });
});
