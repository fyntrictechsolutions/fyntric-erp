"use client";

import { collection, query, where } from "firebase/firestore";
import { Coffee, LogIn, LogOut, Play } from "lucide-react";
import { useState } from "react";
import { useProfile } from "@/components/auth/AuthProvider";
import { friendlyError } from "@/components/resource/ResourcePage";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { inputClasses } from "@/components/ui/fieldStyles";
import { INTERNAL_ROLES, type Role } from "@/config/roles";
import { useLiveQuery } from "@/hooks/useCollection";
import { db } from "@/lib/firebase";
import { breakMinutes, breaksOf, describeBreaks, formatMinutes, openBreak, workedHours } from "@/lib/attendanceBreaks";
import { nowTime, todayISO } from "@/lib/format";
import { createRecord, updateRecord } from "@/lib/records";

/**
 * Today's check-in card: Check in once a day, then Take a break / Resume work as often as needed, and Check out.
 * Hours worked are the time from check-in to check-out less the breaks.
 */
export function CheckInCard() {
  const profile = useProfile();
  const [today] = useState(todayISO);
  const [mode, setMode] = useState("office");
  const [busy, setBusy] = useState(false);
  const isStaff = INTERNAL_ROLES.includes(profile.role as Role);

  const { data, loading } = useLiveQuery(
    () => (isStaff ? query(collection(db(), "attendance"), where("userId", "==", profile.id), where("date", "==", today)) : null),
    `checkin:${profile.id}:${today}`,
  );
  const entry = data[0];

  if (!isStaff) return null;

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      window.alert(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };

  const checkIn = () => act(() => createRecord("attendance", { date: today, checkIn: nowTime(), workMode: mode }, profile));
  const breaks = breaksOf(entry);
  const onBreak = openBreak(entry);
  const takeBreak = () => act(() => updateRecord("attendance", entry!.id, { breaks: [...breaks, { start: nowTime(), end: null }] }));
  const resume = () => act(() => updateRecord("attendance", entry!.id, { breaks: closeOpen(breaks, nowTime()) }));
  const checkOut = () =>
    act(() => {
      const out = nowTime();
      // Checking out during a break ends the break there.
      const closed = closeOpen(breaks, out);
      return updateRecord("attendance", entry!.id, {
        checkOut: out,
        breaks: closed,
        breakMinutes: breakMinutes(closed),
        hours: workedHours(entry!.checkIn, out, closed) ?? null,
      });
    });
  const breakNote = breaks.length
    ? `${breaks.length} break${breaks.length === 1 ? "" : "s"}, ${formatMinutes(breakMinutes(breaks, entry?.checkOut ? undefined : nowTime()))}: ${describeBreaks(breaks)}`
    : "";

  return (
    <Card className="relative mb-6 overflow-hidden p-5">
      <div aria-hidden className="pointer-events-none absolute -top-16 -right-16 size-48 rounded-full bg-brand-500/15 blur-3xl" />
      <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm text-muted">Today</p>
          <p className="font-display text-lg font-semibold text-foreground">
            {loading
              ? "…"
              : !entry
                ? "You haven't checked in yet"
                : entry.checkOut
                  ? `Done for the day: ${String(entry.checkIn)} to ${String(entry.checkOut)}`
                  : onBreak
                    ? `On a break since ${onBreak.start}`
                    : `Working since ${String(entry.checkIn)}`}
          </p>
          {!loading && entry && (
            <p className="mt-0.5 text-sm text-muted">
              {!entry.checkOut && breaks.length > 0 && `Checked in at ${String(entry.checkIn)} · `}
              {entry.checkOut ? `${String(entry.hours ?? 0)}h worked${breaks.length ? " · " : ""}` : ""}
              {breakNote}
            </p>
          )}
        </div>
        {!loading && !entry && (
          <div className="flex gap-2">
            <select className={`${inputClasses} w-36`} value={mode} onChange={(e) => setMode(e.target.value)} aria-label="Work mode">
              <option value="office">Office</option>
              <option value="remote">Remote</option>
              <option value="client_site">Client site</option>
            </select>
            <Button onClick={checkIn} disabled={busy}><LogIn className="size-4" /> Check in</Button>
          </div>
        )}
        {!loading && entry && !entry.checkOut && (
          <div className="flex flex-wrap gap-2">
            {onBreak ? (
              <Button onClick={resume} disabled={busy}><Play className="size-4" /> Resume work</Button>
            ) : (
              <Button variant="secondary" onClick={takeBreak} disabled={busy}><Coffee className="size-4" /> Take a break</Button>
            )}
            <Button variant={onBreak ? "secondary" : "primary"} onClick={checkOut} disabled={busy}><LogOut className="size-4" /> Check out</Button>
          </div>
        )}
      </div>
    </Card>
  );
}

function closeOpen(breaks: { start: string; end: string | null }[], at: string) {
  return breaks.map((b) => (b.end ? b : { ...b, end: at < b.start ? b.start : at }));
}
