/** Birthday reminders for the team, from each employee's "Date of birth" (YYYY-MM-DD). No @/ imports: unit-tested in Node. */

export const BIRTHDAY_DAYS_AHEAD = 7;

export interface Birthday<T> {
  person: T;
  /** The date it falls on this time, YYYY-MM-DD. */
  on: string;
  /** 0 = today. */
  inDays: number;
  /** The age they turn, when the year of birth looks real. */
  turns: number | null;
}

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const pad = (n: number) => String(n).padStart(2, "0");
const utc = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));

/** The next birthday on or after `today` (29 Feb counts as 28 Feb in other years). */
export function nextBirthday(dob: string, today: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dob ?? "");
  if (!m) return null;
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const on = (y: number) => `${y}-${pad(month)}-${pad(month === 2 && day === 29 && !isLeap(y) ? 28 : day)}`;
  const year = Number(today.slice(0, 4));
  const thisYear = on(year);
  return thisYear >= today.slice(0, 10) ? thisYear : on(year + 1);
}

/** Active team members whose birthday is today or within `days`, soonest first. */
export function upcomingBirthdays<T extends object>(people: T[], today: string, days = BIRTHDAY_DAYS_AHEAD): Birthday<T>[] {
  const out: Birthday<T>[] = [];
  for (const person of people) {
    const { status, dateOfBirth } = person as { status?: unknown; dateOfBirth?: unknown };
    if (status === "exited" || typeof dateOfBirth !== "string") continue;
    const on = nextBirthday(dateOfBirth, today);
    if (!on) continue;
    const inDays = Math.round((utc(on) - utc(today)) / 86_400_000);
    if (inDays > days) continue;
    const born = Number(dateOfBirth.slice(0, 4));
    const turns = Number(on.slice(0, 4)) - born;
    out.push({ person, on, inDays, turns: born > 1900 && turns > 0 && turns < 100 ? turns : null });
  }
  return out.sort((a, b) => a.inDays - b.inDays);
}

/** Active team members with no date of birth saved, so HR knows whose to add. */
export function missingBirthdays<T extends object>(people: T[]): T[] {
  return people.filter((p) => {
    const { status, dateOfBirth } = p as { status?: unknown; dateOfBirth?: unknown };
    return status !== "exited" && !(typeof dateOfBirth === "string" && nextBirthday(dateOfBirth, "2000-01-01"));
  });
}
