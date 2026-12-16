// Polite follow-ups are counted in the student's working days, in the student's time zone:
// an email sent on Friday evening has not been "waiting three days" by Monday morning.

/** The calendar date (YYYY-MM-DD) of an instant in a time zone. */
export function localDate(iso: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date(iso));
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function addDays(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function isWorkingDay(date: string, holidays: ReadonlySet<string>): boolean {
  const dow = new Date(`${date}T12:00:00Z`).getUTCDay();
  return dow !== 0 && dow !== 6 && !holidays.has(date);
}

/** Working days that have fully started after the day of `fromIso`, up to and including the day of `nowIso`. */
export function workingDaysSince(fromIso: string, nowIso: string, timeZone: string, holidays: ReadonlySet<string> = new Set()): number {
  const from = localDate(fromIso, timeZone);
  const now = localDate(nowIso, timeZone);
  let n = 0;
  for (let d = addDays(from, 1); d <= now; d = addDays(d, 1)) if (isWorkingDay(d, holidays)) n++;
  return n;
}

/** The date of the n-th working day after the day of `fromIso`. */
export function nthWorkingDayAfter(fromIso: string, n: number, timeZone: string, holidays: ReadonlySet<string> = new Set()): string {
  if (n < 1) throw new RangeError('n must be at least 1');
  let d = localDate(fromIso, timeZone);
  let left = n;
  for (let guard = 0; guard < 400; guard++) {
    d = addDays(d, 1);
    if (isWorkingDay(d, holidays) && --left === 0) return d;
  }
  throw new RangeError('no working day found within 400 days');
}
