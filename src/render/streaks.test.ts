import { describe, expect, it } from 'vitest';
import { createWhale } from '../sim/flight';
import { createLighting } from './material';
import { createStreaks } from './streaks';

describe('streaks behind a dashing whale', () => {
  it('are drawn only while the dash has hold', () => {
    const streaks = createStreaks(createLighting('pictureBook'), 'pictureBook');
    const whale = createWhale();
    streaks.draw(whale, 14, 0);
    expect(streaks.object.visible).toBe(false);
    whale.dash = 0.8;
    streaks.draw(whale, 14, 1);
    expect(streaks.object.visible).toBe(true);
    streaks.draw(null, 14, 2);
    expect(streaks.object.visible).toBe(false);
  });
});
