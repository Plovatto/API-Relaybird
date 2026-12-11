import { describe, expect, it } from 'vitest';
import { nextLocalTime } from '../../src/lib/zoned-time.js';

const SAO_PAULO_THREE = { timeZone: 'America/Sao_Paulo', hour: 3, minute: 0 };

describe('nextLocalTime', () => {
  it('returns the next 03:00 São Paulo on the following day when today has passed', () => {
    const next = nextLocalTime(new Date('2026-12-11T10:00:00.000Z'), SAO_PAULO_THREE);

    expect(next.toISOString()).toBe('2026-12-12T06:00:00.000Z');
  });

  it('returns the same day when the local time has not come yet', () => {
    const next = nextLocalTime(new Date('2026-12-11T05:00:00.000Z'), SAO_PAULO_THREE);

    expect(next.toISOString()).toBe('2026-12-11T06:00:00.000Z');
  });

  it('moves to the next day when now is exactly the local time', () => {
    const next = nextLocalTime(new Date('2026-12-11T06:00:00.000Z'), SAO_PAULO_THREE);

    expect(next.toISOString()).toBe('2026-12-12T06:00:00.000Z');
  });

  it('follows the offset change of a zone with daylight saving time', () => {
    const next = nextLocalTime(new Date('2026-03-08T04:00:00.000Z'), {
      timeZone: 'America/New_York',
      hour: 3,
      minute: 0,
    });

    expect(next.toISOString()).toBe('2026-03-08T07:00:00.000Z');
  });
});
