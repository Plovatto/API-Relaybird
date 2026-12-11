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

const SEARCH_SPAN_MS = 36 * 60 * 60 * 1000;

const zonedMidnight = (date: string, timeZone: string): Date => {
  const wall = utcDay(date);
  let low = Math.floor((wall - SEARCH_SPAN_MS) / 1000);
  let high = Math.floor((wall + SEARCH_SPAN_MS) / 1000);
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (localDate(new Date(middle * 1000), timeZone) >= date) high = middle;
    else low = middle + 1;
  }
  return new Date(low * 1000);
};

export interface PeriodBounds {
  start: Date;
  end: Date;
}

export const periodBounds = (from: string, to: string, timeZone: string): PeriodBounds => ({
  start: zonedMidnight(from, timeZone),
  end: zonedMidnight(addDays(to, 1), timeZone),
});
