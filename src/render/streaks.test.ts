import { describe, expect, it } from 'vitest';
import { createWhale } from '../sim/flight';
import { TAIL_LAG } from '../sim/kick';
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

  it('start with the first push of the tail, before the dash has hold', () => {
    const streaks = createStreaks(createLighting('pictureBook'), 'pictureBook');
    const whale = createWhale();
    whale.kick.amount = 1;
    whale.swimPhase = TAIL_LAG + Math.PI;
    streaks.draw(whale, 14, 0);
    expect(streaks.object.visible).toBe(true);
  });
});
