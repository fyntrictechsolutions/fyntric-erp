/** One break in a working day: "HH:MM" start, and end once they resume (null while on the break). */
export interface WorkBreak {
  start: string;
  end: string | null;
}

const minutes = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};

export function breaksOf(entry: object | null | undefined): WorkBreak[] {
  return Array.isArray((entry as { breaks?: unknown } | null | undefined)?.breaks) ? ((entry as { breaks: WorkBreak[] }).breaks).filter((b) => b && typeof b.start === "string") : [];
}

/** The break still running, if they're on one. */
export function openBreak(entry: object | null | undefined): WorkBreak | null {
  const last = breaksOf(entry).at(-1);
  return last && !last.end ? last : null;
}

/** Total break minutes; a break still running counts up to `until` ("HH:MM"). */
export function breakMinutes(breaks: WorkBreak[], until?: string): number {
  return breaks.reduce((t, b) => {
    const end = b.end ?? until;
    return end ? t + Math.max(0, minutes(end) - minutes(b.start)) : t;
  }, 0);
}

/** Hours worked from check-in to `end`, less breaks, rounded to 2 decimals (undefined if not worked). */
export function workedHours(checkIn: unknown, end: unknown, breaks: WorkBreak[]): number | undefined {
  if (typeof checkIn !== "string" || typeof end !== "string" || !checkIn || !end) return undefined;
  const mins = minutes(end) - minutes(checkIn) - breakMinutes(breaks, end);
  return mins > 0 ? Math.round((mins / 60) * 100) / 100 : undefined;
}

/** "45 min" or "1h 20m". */
export function formatMinutes(mins: number): string {
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

/** "13:00–13:30, 16:10–16:20" for lists and reports. */
export function describeBreaks(breaks: WorkBreak[]): string {
  return breaks.map((b) => `${b.start}–${b.end ?? "…"}`).join(", ");
}
