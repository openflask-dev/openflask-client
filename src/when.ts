// What a person types for --at, as a time that says its zone, which the server needs: it cannot know whose "4pm"
// it is. Read in this machine's time zone.

const pad = (n: number): string => String(n).padStart(2, '0');

// "16:00" (today, or tomorrow when that has passed), "2026-12-03 16:00", or a full date and time with its zone
// (2026-12-03T16:00:00+01:00, or ending in Z). Returns an ISO 8601 time in UTC.
export function atToIso(text: string, now: Date = new Date()): string {
  const value = text.trim();
  const clock = /^(\d{1,2}):(\d{2})$/.exec(value);
  if (clock) {
    const [h, m] = [Number(clock[1]), Number(clock[2])];
    if (h > 23 || m > 59) throw new Error(`"${text}" is not a time of day`);
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m, 0, 0);
    // A time that has passed today means tomorrow's.
    return (today.getTime() > now.getTime() ? today : new Date(today.getTime() + 86_400_000)).toISOString();
  }
  const local = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (local) {
    const [y, mo, d, h, mi, s] = local.slice(1).map((x) => Number(x ?? 0));
    const at = new Date(y, mo - 1, d, h, mi, s, 0);
    if (Number.isNaN(at.getTime()) || at.getMonth() !== mo - 1) throw new Error(`"${text}" is not a date and time`);
    return at.toISOString();
  }
  if (/(Z|[+-]\d{2}:?\d{2})$/i.test(value) && !Number.isNaN(Date.parse(value))) return new Date(value).toISOString();
  throw new Error(
    `"${text}": write a time of day (16:00), a date and time (${pad(now.getFullYear())}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} 16:00), or one with its zone (…T16:00:00+01:00)`,
  );
}

// How a start is said back to the person: its time in their zone.
export const said = (startsAt: number): string => new Date(startsAt).toLocaleString();
