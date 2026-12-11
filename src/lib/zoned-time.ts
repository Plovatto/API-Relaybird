export interface DailyTime {
  timeZone: string;
  hour: number;
  minute: number;
}

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const SECOND_MS = 1000;

const wallClockIn = (instant: Date, timeZone: string): WallClock => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(instant);
  const value = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((part) => part.type === type)?.value);
  return {
    year: value('year'),
    month: value('month'),
    day: value('day'),
    hour: value('hour'),
    minute: value('minute'),
    second: value('second'),
  };
};

const offsetMs = (instant: Date, timeZone: string): number => {
  const wall = wallClockIn(instant, timeZone);
  const asUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
  return asUtc - Math.floor(instant.getTime() / SECOND_MS) * SECOND_MS;
};

export const nextLocalTime = (now: Date, { timeZone, hour, minute }: DailyTime): Date => {
  const today = wallClockIn(now, timeZone);
  const atDay = (dayOffset: number): Date => {
    const wall = Date.UTC(today.year, today.month - 1, today.day + dayOffset, hour, minute);
    const estimate = wall - offsetMs(new Date(wall), timeZone);
    return new Date(wall - offsetMs(new Date(estimate), timeZone));
  };
  const candidate = atDay(0);
  return candidate.getTime() > now.getTime() ? candidate : atDay(1);
};
