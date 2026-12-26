import { describe, expect, it } from 'vitest';
import {
  chooseWeather,
  CONDITIONS,
  createWeather,
  forecast,
  overcastAt,
  rainAt,
  rainbowStrength,
  SPELL_SECONDS,
  stepWeather,
  weatherLight,
} from './weather';
import { daylight } from './timeLight';

const spells = Array.from({ length: 400 }, (_, i) => forecast(i * SPELL_SECONDS + 1, 0));

describe('forecast', () => {
  it('starts clear and visits every kind, mostly clear', () => {
    expect(spells[0]).toBe('clear');
    expect(new Set(spells)).toEqual(new Set(['clear', 'cloudy', 'rain', 'fog']));
    expect(spells.filter((kind) => kind === 'clear').length).toBeGreaterThan(160);
  });

  it('usually clears up after rain', () => {
    const after = spells.filter((_, i) => i > 0 && spells[i - 1] === 'rain');
    expect(after.filter((kind) => kind === 'clear').length / after.length).toBeGreaterThan(0.55);
  });

  it('comes in another order for another seed', () => {
    const other = Array.from({ length: 400 }, (_, i) => forecast(i * SPELL_SECONDS + 1, 12345));
    expect(other).not.toEqual(spells);
    expect(other[0]).toBe('clear');
  });

  it('holds for a whole spell', () => {
    expect(forecast(SPELL_SECONDS * 7, 0)).toBe(forecast(SPELL_SECONDS * 8 - 1, 0));
  });
});

describe('stepWeather', () => {
  const run = (weather: ReturnType<typeof createWeather>, seconds: number) => {
    for (let i = 0; i < seconds * 10; i++) stepWeather(weather, 0, 0.1);
  };

  it('starts in the chosen weather at once', () => {
    const weather = createWeather();
    weather.override = 'rain';
    stepWeather(weather, 0, 0.1);
    expect(weather.rain).toBe(CONDITIONS.rain.rain);
  });

  it('keeps the clouds until the rain has stopped', () => {
    const weather = createWeather();
    weather.override = 'rain';
    stepWeather(weather, 0, 0.1);
    weather.override = 'clear';
    for (let i = 0; i < 300 && weather.rain > 0; i++) {
      stepWeather(weather, 0, 0.1);
      if (weather.rain > 0) {
        expect(weather.cloudAmount).toBe(CONDITIONS.rain.cloudAmount);
        expect(weather.overcast).toBe(CONDITIONS.rain.overcast);
      }
    }
    expect(weather.rain).toBe(0);
    run(weather, 30);
    expect(weather).toMatchObject(CONDITIONS.clear);
  });

  it('leaves a rainbow after rain even when time runs fast', () => {
    const weather = createWeather();
    weather.override = 'rain';
    stepWeather(weather, 0, 0.1);
    weather.override = 'clear';
    let brightest = 0;
    for (let i = 1; i <= 600; i++) {
      stepWeather(weather, i * 0.1 * 20, 0.1);
      brightest = Math.max(brightest, rainbowStrength(weather, 0.3));
    }
    expect(brightest).toBeGreaterThan(0.9);
    expect(weather.wet).toBe(0);
  });

  it('never changes suddenly afterwards', () => {
    const weather = createWeather();
    stepWeather(weather, 0, 0.1);
    weather.setting = 'rain';
    stepWeather(weather, 0, 0.1);
    expect(weather.overcast).toBeGreaterThan(0);
    expect(weather.overcast).toBeLessThan(0.05);
    run(weather, 20);
    expect(weather.rain).toBe(1);
  });

  it('starts raining only after the sky has clouded over', () => {
    const weather = createWeather();
    stepWeather(weather, 0, 0.1);
    weather.setting = 'rain';
    run(weather, 2);
    expect(weather.rain).toBe(0);
  });

  it('dries faster when the clock runs fast', () => {
    const weather = createWeather();
    weather.setting = 'rain';
    stepWeather(weather, 0, 0.1);
    weather.setting = 'auto';
    for (let i = 1; i <= 300; i++) stepWeather(weather, i * 1.6, 0.1);
    expect(weather.rain).toBe(0);
    expect(weather.wet).toBe(0);
  });

  it('keeps up with the forecast at 16 times speed, without jumping', () => {
    const weather = createWeather();
    let seconds = 0;
    let previous = 0;
    let largest = 0;
    let most = 0;
    for (let i = 0; i < 3000; i++) {
      seconds += 1.6;
      stepWeather(weather, seconds, 0.1);
      largest = Math.max(largest, Math.abs(weather.rain - previous));
      most = Math.max(most, (previous = weather.rain));
    }
    expect(most).toBe(1);
    expect(largest).toBeLessThan(0.05);
  });

  it('does not make the ground wet all at once', () => {
    const weather = createWeather();
    stepWeather(weather, 0, 0.1);
    weather.setting = 'rain';
    let largest = 0;
    for (let i = 0; i < 400; i++) {
      const before = weather.wet;
      stepWeather(weather, 0, 0.1);
      largest = Math.max(largest, weather.wet - before);
    }
    expect(weather.wet).toBe(1);
    expect(largest).toBeLessThan(0.05);
  });

  it('lets a later choice in the settings win over the URL', () => {
    const weather = createWeather();
    weather.override = 'rain';
    chooseWeather(weather, 'fog');
    expect(weather.override).toBe('rain');
    stepWeather(weather, 0, 0.1);
    chooseWeather(weather, 'fog');
    expect(weather.override).toBe('rain');
    chooseWeather(weather, 'clear');
    expect(weather.override).toBeNull();
    expect(weather.setting).toBe('clear');
  });

  it('takes about a minute to follow the forecast', () => {
    const weather = createWeather();
    weather.setting = 'fog';
    stepWeather(weather, 0, 0.1);
    weather.setting = 'auto';
    run(weather, 30);
    expect(weather.fog).toBeGreaterThan(0.3);
    expect(weather.fog).toBeLessThan(0.7);
  });

  it('lets the debug choice win over the setting', () => {
    const weather = createWeather();
    weather.setting = 'rain';
    weather.override = 'clear';
    stepWeather(weather, 0, 0.1);
    expect(weather.rain).toBe(0);
  });

  it('keeps the ground wet for a while after rain', () => {
    const weather = createWeather();
    weather.setting = 'rain';
    stepWeather(weather, 0, 0.1);
    weather.setting = 'clear';
    run(weather, 30);
    expect(weather.wet).toBeGreaterThan(0.5);
    run(weather, 300);
    expect(weather.wet).toBe(0);
  });
});

describe('rainbowStrength', () => {
  const after = { wet: 1, rain: 0, overcast: 0 };

  it('appears only after rain with a low sun', () => {
    expect(rainbowStrength(after, 0.3)).toBeCloseTo(1);
    expect(rainbowStrength({ ...after, wet: 0 }, 0.3)).toBe(0);
    expect(rainbowStrength({ ...after, rain: 1 }, 0.3)).toBe(0);
    expect(rainbowStrength(after, 0.8)).toBe(0);
    expect(rainbowStrength(after, -0.1)).toBe(0);
  });
});

describe('weatherLight', () => {
  it('dims and greys the sun under an overcast sky', () => {
    const clear = daylight(17, false);
    const dull = weatherLight(clear, 0.9);
    const spread = (c: number[]) => Math.max(...c) - Math.min(...c);
    expect(dull.lightColor[0]).toBeLessThan(clear.lightColor[0] * 0.6);
    expect(spread(dull.lightColor) / dull.lightColor[0]).toBeLessThan(spread(clear.lightColor) / clear.lightColor[0]);
    expect(dull.shadow).toBeLessThan(clear.shadow * 0.3);
    expect(dull.ambientColor[2]).toBeGreaterThan(clear.ambientColor[2] * 0.6);
  });

  it('leaves a clear sky as it is', () => {
    expect(weatherLight(daylight(17, true), 0)).toEqual(daylight(17, true));
  });
});

describe('altitude', () => {
  it('has no rain and an open sky above the rain clouds', () => {
    expect(rainAt(1, 100)).toBe(1);
    expect(rainAt(1, 1000)).toBe(0);
    expect(overcastAt(0.9, 100)).toBeCloseTo(0.9);
    expect(overcastAt(0.9, 2000)).toBe(0);
  });
});
