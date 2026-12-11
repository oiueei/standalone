import { describe, test, expect, beforeEach, afterEach } from 'vitest';
import { stretchHours } from './assetStretch';

// The length of a shared thing's stretch is judged by the server on the wall clock
// (naive datetimes), so the page must say the same length across a change of clock
// time. The suite fixes no time zone; these tests set Madrid's for themselves (Node
// reads TZ again when it is assigned) and put back whatever was there.
describe('how long a stretch lasts, across a change of clock time', () => {
  let tz;
  beforeEach(() => {
    tz = globalThis.process.env.TZ;
    globalThis.process.env.TZ = 'Europe/Madrid';
  });
  afterEach(() => {
    if (tz === undefined) delete globalThis.process.env.TZ;
    else globalThis.process.env.TZ = tz;
  });

  test('the night the clocks go forward (28 March 2027), 22:00 to 10:00 is 12 hours', () => {
    const stretch = [new Date(2027, 2, 27, 22, 0), new Date(2027, 2, 28, 10, 0)];
    // The zone really is Madrid's: only 11 hours pass.
    expect(stretch[1] - stretch[0]).toBe(11 * 3600000);

    expect(stretchHours(stretch)).toBe(12);
  });

  test('the night the clocks go back (31 October 2027), 22:00 to 10:00 is 12 hours', () => {
    const stretch = [new Date(2027, 9, 30, 22, 0), new Date(2027, 9, 31, 10, 0)];
    expect(stretch[1] - stretch[0]).toBe(13 * 3600000);

    expect(stretchHours(stretch)).toBe(12);
  });

  test('any other night, and a half hour, are counted as they were', () => {
    expect(stretchHours([new Date(2027, 0, 8, 18, 0), new Date(2027, 0, 9, 10, 30)])).toBe(16.5);
  });
});
