const DAY_MS = 86_400_000;

const wallClock = (instant: number, timeZone: string): Record<string, number> => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(instant));
  const values: Record<string, number> = {};
  for (const part of parts) values[part.type] = Number(part.value);
  return values;
};

const offsetMs = (instant: number, timeZone: string): number => {
  const wall = wallClock(instant, timeZone);
  const asUtc = Date.UTC(
    wall['year'] ?? 0,
    (wall['month'] ?? 1) - 1,
    wall['day'] ?? 1,
    wall['hour'] ?? 0,
    wall['minute'] ?? 0,
    wall['second'] ?? 0,
  );
  return asUtc - Math.floor(instant / 1000) * 1000;
};

const utcDay = (date: string): number =>
  Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));

const isoDay = (utcMs: number): string => new Date(utcMs).toISOString().slice(0, 10);

const addDays = (date: string, days: number): string => isoDay(utcDay(date) + days * DAY_MS);

export const inclusiveDays = (from: string, to: string): number =>
  Math.round((utcDay(to) - utcDay(from)) / DAY_MS) + 1;

export const localDate = (instant: Date, timeZone: string): string => {
  const wall = wallClock(instant.getTime(), timeZone);
  return isoDay(Date.UTC(wall['year'] ?? 0, (wall['month'] ?? 1) - 1, wall['day'] ?? 1));
};

const zonedMidnight = (date: string, timeZone: string): Date => {
  const wall = utcDay(date);
  const first = wall - offsetMs(wall, timeZone);
  return new Date(wall - offsetMs(first, timeZone));
};

export interface PeriodBounds {
  start: Date;
  end: Date;
}

export const periodBounds = (from: string, to: string, timeZone: string): PeriodBounds => ({
  start: zonedMidnight(from, timeZone),
  end: zonedMidnight(addDays(to, 1), timeZone),
});
