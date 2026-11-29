// Pure date helpers. Asana `due_on` values are calendar dates ("YYYY-MM-DD") with no
// time zone, so every comparison here is done on local calendar dates, never via
// `new Date("YYYY-MM-DD")` (which parses as UTC midnight).

export type DueBucket = "overdue" | "today" | "upcoming" | "none";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function pad(n: number): string {
  return n < 10 ? "0" + n : String(n);
}

/** Local calendar date as YYYY-MM-DD. */
export function toISODate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function localToday(now: Date = new Date()): string {
  return toISODate(now);
}

/** Parses YYYY-MM-DD into a local-midnight Date, or null if malformed. */
export function parseISODate(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export function addDays(iso: string, days: number): string {
  const d = parseISODate(iso);
  if (!d) return iso;
  d.setDate(d.getDate() + days);
  return toISODate(d);
}

export function daysBetween(fromIso: string, toIso: string): number {
  const a = parseISODate(fromIso);
  const b = parseISODate(toIso);
  if (!a || !b) return NaN;
  return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}

export function dueBucket(due: string | null | undefined, today: string): DueBucket {
  if (!due) return "none";
  if (due < today) return "overdue";
  if (due === today) return "today";
  return "upcoming";
}

/** Human-friendly due label: Today, Tomorrow, Yesterday, weekday within a week, else "Jul 15". */
export function formatDue(due: string, today: string): string {
  const diff = daysBetween(today, due);
  const d = parseISODate(due);
  if (!d || isNaN(diff)) return due;
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  if (diff > 1 && diff < 7) return WEEKDAYS[d.getDay()];
  const sameYear = due.slice(0, 4) === today.slice(0, 4);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}` + (sameYear ? "" : `, ${d.getFullYear()}`);
}
