import { describe, expect, it } from 'vitest';
import { placeBelow } from './styleMenu';

describe('画風の一覧の位置', () => {
  it('ボタンの右端にそろえて、下に出す', () => {
    expect(placeBelow({ right: 600, bottom: 60 }, 160, 640)).toEqual({ top: 68, right: 40 });
  });

  it('左へはみ出すときは、画面の中へ寄せる', () => {
    expect(placeBelow({ right: 60, bottom: 60 }, 160, 360).right).toBe(192);
  });

  it('ボタンが画面の右端でも、端から離す', () => {
    expect(placeBelow({ right: 360, bottom: 60 }, 160, 360).right).toBe(8);
  });
});
