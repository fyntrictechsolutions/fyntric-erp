"use client";

import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, Clock } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Spinner } from "@/components/ui/Spinner";
import { cn } from "@/lib/cn";
import { deadlineOf, LETTERS, readInvite, saveAnswers, startExam, submitExam, type ExamInvite } from "@/lib/exams";

type Load = { token: string; invite: ExamInvite | null; failed: boolean };
type SaveState = "idle" | "saving" | "saved" | "error";

/** The candidate's test page: intro, the timed test, and the thank-you screen. */
export function ExamTaker() {
  const token = useSearchParams().get("t");
  const [load, setLoad] = useState<Load | null>(null);

  useEffect(() => {
    if (!token) return;
    let live = true;
    readInvite(token)
      .then((invite) => live && setLoad({ token, invite, failed: false }))
      .catch(() => live && setLoad({ token, invite: null, failed: true }));
    return () => {
      live = false;
    };
  }, [token]);

  const current = load && load.token === token ? load : null;
  if (token && !current) return <Centered><Spinner className="size-8" /></Centered>;
  if (!token || !current?.invite)
    return (
      <Message title="This test link isn't available" text="It may have been withdrawn or replaced. Please contact the person who sent it to you." />
    );
  return <Exam key={current.invite.id} initial={current.invite} />;
}

function Exam({ initial }: { initial: ExamInvite }) {
  const [invite, setInvite] = useState(initial);
  const [answers, setAnswers] = useState<Record<string, number>>(initial.answers ?? {});
  const [index, setIndex] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  /** Server clock minus this device's clock, measured when the test starts. */
  const [skew, setSkew] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [reviewing, setReviewing] = useState(false);
  const [timedOut, setTimedOut] = useState(false);

  const answersRef = useRef(answers);
  const switchesRef = useRef(initial.tabSwitches ?? 0);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const finishing = useRef(false);

  const started = invite.status === "started";
  const deadline = deadlineOf(invite);
  const remaining = deadline != null ? deadline - (now + skew) : null;
  const expired = invite.status === "invited" && invite.expiresAt.toMillis() < now;


  const persist = useCallback(async () => {
    if (finishing.current) return;
    setSaveState("saving");
    try {
      await saveAnswers(invite.id, answersRef.current, switchesRef.current);
      setSaveState("saved");
    } catch {
      setSaveState("error");
    }
  }, [invite.id]);

  const queueSave = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(persist, 700);
  }, [persist]);

  const finish = useCallback(
    async (auto: boolean) => {
      if (finishing.current) return;
      finishing.current = true;
      if (saveTimer.current) clearTimeout(saveTimer.current);
      setBusy(true);
      try {
        await submitExam(invite.id, answersRef.current, switchesRef.current);
        if (auto) setTimedOut(true);
        setInvite((i) => ({ ...i, status: "submitted" }));
      } catch {
        // Past the deadline the server refuses changes; the answers saved so far are what counts.
        if (auto) {
          setTimedOut(true);
          setInvite((i) => ({ ...i, status: "submitted" }));
        } else {
          finishing.current = false;
          setError("We couldn't submit just now. Check your internet connection and press Submit again.");
        }
      } finally {
        setBusy(false);
      }
    },
    [invite.id],
  );

  // Clock tick while the test runs; when time's up, submit whatever is answered.
  useEffect(() => {
    if (!started) return;
    const t = setInterval(() => {
      const at = Date.now();
      setNow(at);
      if (deadline != null && deadline - (at + skew) <= 0) void finish(true);
    }, 1000);
    return () => clearInterval(t);
  }, [started, deadline, skew, finish]);

  // Leaving the tab is recorded (HR sees the count), and the candidate is told so up front.
  useEffect(() => {
    if (!started) return;
    const onHide = () => {
      if (document.visibilityState === "hidden" && !finishing.current) {
        switchesRef.current += 1;
        void persist();
      }
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [started, persist]);

  // Warn before closing the tab mid-test.
  useEffect(() => {
    if (!started) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [started]);

  const begin = async () => {
    setBusy(true);
    setError(null);
    try {
      await startExam(invite.id);
      const fresh = await readInvite(invite.id);
      if (fresh?.startedAt) setSkew(fresh.startedAt.toMillis() - Date.now());
      if (fresh) setInvite(fresh);
      setNow(Date.now());
    } catch {
      setError("The test couldn't be started. The link may have expired; please contact the person who sent it.");
    } finally {
      setBusy(false);
    }
  };

  const choose = (qid: string, option: number) => {
    const next = { ...answersRef.current, [qid]: option };
    answersRef.current = next;
    setAnswers(next);
    queueSave();
  };

  // ---------- screens ----------

  if (invite.status === "submitted")
    return (
      <Message
        icon="done"
        title={timedOut ? "Time is up" : "Your test has been submitted"}
        text={`${timedOut ? "Your saved answers have been recorded. " : ""}Thank you, ${invite.candidateName || "candidate"}. ${invite.companyName || "We"} will contact you about the next step.`}
      />
    );
  if (expired) return <Message title="This test link has expired" text="Please contact the person who sent it if you still want to take the test." />;

  const questions = invite.questions;
  const total = questions.length;
  const sections = [...new Set(questions.map((q) => q.section))];

  if (!started)
    return (
      <Shell company={invite.companyName}>
        <Card className="p-6 sm:p-8">
          <h1 className="font-display text-2xl font-semibold text-foreground">{invite.title}</h1>
          <p className="mt-1 text-sm text-muted">For {invite.candidateName}</p>
          <dl className="mt-6 grid grid-cols-3 gap-3 text-center">
            {[
              ["Questions", String(total)],
              ["Time", `${invite.durationMin} min`],
              ["Sections", String(sections.length)],
            ].map(([k, v]) => (
              <div key={k} className="rounded-xl bg-tint-strong px-2 py-3">
                <dt className="text-xs text-subtle">{k}</dt>
                <dd className="mt-0.5 font-display text-lg font-semibold text-foreground">{v}</dd>
              </div>
            ))}
          </dl>
          <ul className="mt-6 list-disc space-y-1.5 pl-5 text-sm text-muted">
            <li>The timer starts when you press Start and can&apos;t be paused. When it reaches zero, your answers are submitted automatically.</li>
            <li>You can take the test only once. Your answers are saved as you go, so if your connection drops, open the same link again to continue.</li>
            <li>Stay on this page until you finish. Leaving it (switching tabs or apps) is recorded and shown to the hiring team.</li>
            <li>Work on your own, without searching online or using AI tools.</li>
            {invite.instructions && <li className="whitespace-pre-line">{invite.instructions}</li>}
          </ul>
          {error && <ErrorNote text={error} />}
          <Button className="mt-6 w-full sm:w-auto" onClick={begin} disabled={busy}>
            {busy ? "Starting…" : "Start the test"}
          </Button>
        </Card>
      </Shell>
    );

  const q = questions[index];
  const answeredCount = questions.filter((x) => answers[x.id] != null).length;
  const mins = remaining != null ? Math.max(0, Math.floor(remaining / 60000)) : 0;
  const secs = remaining != null ? Math.max(0, Math.floor((remaining % 60000) / 1000)) : 0;
  const low = remaining != null && remaining < 5 * 60000;

  return (
    <Shell
      company={invite.companyName}
      right={
        <span className={cn("inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-mono text-sm font-semibold", low ? "bg-red-500/12 text-red-700 dark:text-red-300" : "bg-tint-strong text-foreground")}>
          <Clock className="size-4" /> {String(mins).padStart(2, "0")}:{String(secs).padStart(2, "0")}
        </span>
      }
    >
      {reviewing ? (
        <Card className="p-6">
          <h2 className="font-display text-lg font-semibold text-foreground">Submit your test?</h2>
          <p className="mt-2 text-sm text-muted">
            You have answered {answeredCount} of {total} questions.
            {answeredCount < total && " Unanswered questions score zero, and there is no negative marking, so it's worth answering every question."}
          </p>
          <p className="mt-2 text-sm text-muted">You can&apos;t change your answers after submitting.</p>
          {error && <ErrorNote text={error} />}
          <div className="mt-5 flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setReviewing(false)} disabled={busy}>
              Go back
            </Button>
            <Button onClick={() => finish(false)} disabled={busy}>
              {busy ? "Submitting…" : "Submit now"}
            </Button>
          </div>
        </Card>
      ) : (
        <>
          <Card className="p-5 sm:p-7">
            <div className="mb-4 flex items-center justify-between gap-3 text-xs text-subtle">
              <span className="font-medium text-accent">{q.section}</span>
              <span>
                Question {index + 1} of {total}
              </span>
            </div>
            <div className="select-none" onCopy={(e) => e.preventDefault()} onContextMenu={(e) => e.preventDefault()}>
              <p className="whitespace-pre-line text-base text-foreground">{q.text}</p>
              {q.code && <pre className="mt-3 overflow-x-auto rounded-lg bg-tint-strong px-4 py-3 font-mono text-sm text-foreground">{q.code}</pre>}
              <div className="mt-5 grid gap-2">
                {q.options.map((o, k) => {
                  const picked = answers[q.id] === o.i;
                  return (
                    <button
                      key={o.i}
                      type="button"
                      onClick={() => choose(q.id, o.i)}
                      className={cn(
                        "flex items-start gap-3 rounded-xl border px-4 py-3 text-left text-sm transition-colors",
                        picked ? "border-brand-500 bg-brand-500/10 text-foreground" : "border-line-strong bg-surface text-foreground hover:bg-tint-strong",
                      )}
                      aria-pressed={picked}
                    >
                      <span className={cn("grid size-6 shrink-0 place-items-center rounded-full border text-xs font-semibold", picked ? "border-brand-500 bg-brand-600 text-white" : "border-line-strong text-muted")}>
                        {LETTERS[k]}
                      </span>
                      <span className="pt-0.5">{o.text}</span>
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="mt-6 flex items-center justify-between gap-2">
              <Button variant="secondary" onClick={() => setIndex((i) => Math.max(0, i - 1))} disabled={index === 0}>
                <ChevronLeft className="size-4" /> Previous
              </Button>
              {index < total - 1 ? (
                <Button onClick={() => setIndex((i) => Math.min(total - 1, i + 1))}>
                  Next <ChevronRight className="size-4" />
                </Button>
              ) : (
                <Button onClick={() => setReviewing(true)}>Finish</Button>
              )}
            </div>
          </Card>

          <Card className="mt-4 p-4 sm:p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
              <span>
                Answered {answeredCount} of {total}
              </span>
              <span>{saveState === "saving" ? "Saving…" : saveState === "saved" ? "All answers saved" : saveState === "error" ? "Not saved yet, check your connection" : ""}</span>
            </div>
            <div className="grid grid-cols-8 gap-1.5 sm:grid-cols-10">
              {questions.map((x, i) => (
                <button
                  key={x.id}
                  type="button"
                  onClick={() => setIndex(i)}
                  className={cn(
                    "h-8 rounded-md text-xs font-medium",
                    i === index ? "ring-2 ring-brand-500" : "",
                    answers[x.id] != null ? "bg-brand-600 text-white" : "bg-tint-strong text-muted hover:text-foreground",
                  )}
                  aria-label={`Question ${i + 1}${answers[x.id] != null ? ", answered" : ""}`}
                >
                  {i + 1}
                </button>
              ))}
            </div>
            <Button variant="secondary" size="sm" className="mt-4" onClick={() => setReviewing(true)}>
              Submit test
            </Button>
          </Card>
        </>
      )}
    </Shell>
  );
}

// ---------- layout pieces ----------

function Shell({ company, right, children }: { company: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-background px-4 py-6 sm:py-10">
      <div className="mx-auto max-w-2xl">
        <div className="mb-4 flex items-center justify-between gap-3">
          <p className="text-sm font-medium text-muted">{company}</p>
          {right}
        </div>
        {children}
      </div>
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="grid min-h-dvh place-items-center bg-background px-6">{children}</div>;
}

function Message({ title, text, icon }: { title: string; text: string; icon?: "done" }) {
  return (
    <Centered>
      <div className="max-w-md text-center">
        {icon === "done" ? <CheckCircle2 className="mx-auto size-10 text-emerald-600" /> : <AlertTriangle className="mx-auto size-10 text-amber-500" />}
        <p className="mt-4 font-display text-xl font-semibold text-foreground">{title}</p>
        <p className="mt-2 text-sm text-muted">{text}</p>
      </div>
    </Centered>
  );
}

function ErrorNote({ text }: { text: string }) {
  return <p className="mt-4 rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">{text}</p>;
}
