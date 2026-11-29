"use client";

import { doc, onSnapshot } from "firebase/firestore";
import { CheckCircle2, ClipboardCheck, Copy, Mail, MessageCircle, XCircle } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useProfile } from "@/components/auth/AuthProvider";
import { friendlyError } from "@/components/resource/RecordEditor";
import { useSettings } from "@/components/settings/SettingsProvider";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { inputClasses, labelClasses } from "@/components/ui/fieldStyles";
import { useModuleRecords, useRecord } from "@/hooks/useCollection";
import { cn } from "@/lib/cn";
import {
  cancelExamInvite, createExamInvite, deadlineOf, examUrl, gradeInvite, LETTERS, saveResult,
  type AptitudeRecord, type AptitudeResult, type ExamInvite, type ExamPaper,
} from "@/lib/exams";
import { db } from "@/lib/firebase";
import { formatDate } from "@/lib/format";
import { mailHref, whatsAppHref } from "@/lib/share";
import type { BaseRecord } from "@/types";

const linkButton =
  "inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 text-xs font-medium text-foreground hover:bg-tint-strong";

/** Candidate page > Aptitude test: send a test link, follow it, and see the score. */
export function CandidateAptitude({ candidate, canEdit }: { candidate: BaseRecord; canEdit: boolean }) {
  const apt = candidate.aptitude as AptitudeRecord | null | undefined;
  return apt?.token ? <SentTest candidate={candidate} apt={apt} canEdit={canEdit} /> : <SendTest candidate={candidate} canEdit={canEdit} />;
}

function SendTest({ candidate, canEdit }: { candidate: BaseRecord; canEdit: boolean }) {
  const profile = useProfile();
  const settings = useSettings();
  const { data: papers, loading } = useModuleRecords<ExamPaper>("exams", profile);
  const usable = papers.filter((p) => p.active !== false);
  const [paperId, setPaperId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chosen = usable.find((p) => p.id === paperId) ?? usable[0];

  const send = async () => {
    if (!chosen) return;
    setBusy(true);
    setError(null);
    try {
      await createExamInvite(chosen, candidate, settings.business.name);
    } catch (e) {
      setError(friendlyError(e));
      setBusy(false);
    }
  };

  if (!loading && usable.length === 0)
    return (
      <Card>
        <EmptyState
          icon={ClipboardCheck}
          title="No question paper to send"
          description="Import a question paper first, under Hiring > Test papers."
          action={<Link href="/hr/hiring/tests" className="text-sm font-medium text-accent hover:underline">Go to Test papers</Link>}
        />
      </Card>
    );

  return (
    <Card className="p-5 sm:p-6">
      <p className="font-medium text-foreground">Send an online aptitude test</p>
      <p className="mt-1 text-sm text-muted">
        You get a private link to send by WhatsApp or email. The candidate opens it without signing in, and the timer starts when they press Start. Questions and options are shuffled for each candidate.
      </p>
      {canEdit && (
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <div className="min-w-56 flex-1">
            <label className={labelClasses} htmlFor="paper">
              Question paper
            </label>
            <select id="paper" className={inputClasses} value={chosen?.id ?? ""} onChange={(e) => setPaperId(e.target.value)} disabled={loading}>
              {usable.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title} ({p.questions.length} questions, {p.durationMin} min)
                </option>
              ))}
            </select>
          </div>
          <Button onClick={send} disabled={busy || !chosen}>
            {busy ? "Creating…" : "Create test link"}
          </Button>
        </div>
      )}
      {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
    </Card>
  );
}

function SentTest({ candidate, apt, canEdit }: { candidate: BaseRecord; apt: AptitudeRecord; canEdit: boolean }) {
  const settings = useSettings();
  const [invite, setInvite] = useState<{ token: string; data: ExamInvite | null } | null>(null);
  const { data: paper } = useRecord<ExamPaper>("exams", apt.paperId);
  const [now, setNow] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [showAnswers, setShowAnswers] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(
    () =>
      onSnapshot(
        doc(db(), "examInvites", apt.token),
        (snap) => setInvite({ token: apt.token, data: snap.exists() ? ({ id: snap.id, ...snap.data() } as ExamInvite) : null }),
        () => setInvite({ token: apt.token, data: null }),
      ),
    [apt.token],
  );
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const live = invite && invite.token === apt.token ? invite.data : null;
  const graded = live && paper ? gradeInvite(live, paper, now) : null;
  const result: AptitudeResult | null = graded ?? apt.result ?? null;

  // Keep the score on the candidate record (shown in the Hiring list) once the test is over.
  const savedScore = apt.result ? `${apt.result.score}/${apt.result.finish}/${apt.result.tabSwitches}` : "";
  const newScore = graded ? `${graded.score}/${graded.finish}/${graded.tabSwitches}` : "";
  useEffect(() => {
    if (canEdit && graded && newScore !== savedScore) void saveResult(candidate, graded).catch(() => undefined);
    // Only when the score itself changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newScore, savedScore, canEdit]);

  const url = examUrl(apt.token);
  const message = `Hello ${String(candidate.fullName ?? "")},\n\nThank you for applying to ${settings.business.name}. Please take our online aptitude test using this link:\n${url}\n\nIt has ${paper?.questions.length ?? "multiple-choice"} questions and takes ${paper?.durationMin ?? 60} minutes. The timer starts when you press Start, so open it when you have uninterrupted time, a stable internet connection and a quiet place. The link is valid until ${formatDate(apt.expiresAt)}.\n\nAll the best,\n${settings.business.name}`;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("Copy this message:", message);
    }
  };
  const cancel = async () => {
    try {
      await cancelExamInvite(candidate);
    } catch (e) {
      setError(friendlyError(e));
    }
  };

  const deadline = live ? deadlineOf(live) : null;
  const status = result
    ? { label: result.finish === "submitted" ? "Submitted" : "Time ran out", tone: "green" as const }
    : live?.status === "started"
      ? { label: `In progress${deadline ? `, ${Math.max(0, Math.round((deadline - now) / 60000))} min left` : ""}`, tone: "blue" as const }
      : live && live.expiresAt.toMillis() < now
        ? { label: "Link expired", tone: "red" as const }
        : invite && !live
          ? { label: "Link withdrawn", tone: "red" as const }
          : { label: "Not started", tone: "amber" as const };

  return (
    <div className="space-y-6">
      <Card className="p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="font-medium text-foreground">{apt.paperTitle}</p>
            <p className="mt-1 text-sm text-muted">
              Link created {formatDate(apt.invitedAt)}
              {!result && live?.status === "invited" && `, valid until ${formatDate(apt.expiresAt)}`}
            </p>
          </div>
          <Badge tone={status.tone}>{status.label}</Badge>
        </div>

        {!result && live?.status !== "started" && (
          <div className="mt-4">
            <p className="mb-2 rounded-lg bg-tint-strong px-3 py-2 font-mono text-xs break-all text-foreground">{url}</p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={copy}>
                <Copy className="size-3.5" /> {copied ? "Copied" : "Copy message"}
              </Button>
              <a className={linkButton} href={whatsAppHref(candidate.phone, message)} target="_blank" rel="noreferrer">
                <MessageCircle className="size-3.5" /> WhatsApp
              </a>
              <a className={linkButton} href={mailHref(candidate.email, `Online aptitude test: ${settings.business.name}`, message)}>
                <Mail className="size-3.5" /> Email
              </a>
            </div>
          </div>
        )}

        {canEdit && (
          <div className="mt-4 border-t border-line pt-4">
            {confirmCancel ? (
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm text-foreground">{result ? "Remove this test and its score so you can send a new one?" : "Withdraw this link? The candidate won't be able to open it."}</p>
                <Button size="sm" variant="secondary" onClick={() => setConfirmCancel(false)}>
                  Keep it
                </Button>
                <Button size="sm" variant="danger" onClick={cancel}>
                  {result ? "Remove" : "Withdraw"}
                </Button>
              </div>
            ) : (
              <Button size="sm" variant="ghost" onClick={() => setConfirmCancel(true)}>
                {result ? "Remove and send a new test" : "Withdraw link"}
              </Button>
            )}
          </div>
        )}
        {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
      </Card>

      {result && (
        <Card className="p-5 sm:p-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-xs font-medium tracking-wide text-subtle uppercase">Score</p>
              <p className="font-display text-3xl font-semibold text-foreground">
                {result.score} <span className="text-lg text-muted">/ {result.outOf}</span>
              </p>
              {result.band && <p className="text-sm text-muted">{result.band}</p>}
            </div>
            <Badge tone={result.meetsCutoff ? "green" : "red"} className="text-sm">
              {result.meetsCutoff ? (
                <span className="inline-flex items-center gap-1">
                  <CheckCircle2 className="size-4" /> Meets the cut-off
                </span>
              ) : (
                <span className="inline-flex items-center gap-1">
                  <XCircle className="size-4" /> Below the cut-off
                </span>
              )}
            </Badge>
          </div>
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            {result.sections.map((s) => {
              const short = s.minMarks != null && s.score < s.minMarks;
              return (
                <div key={s.name} className="rounded-xl bg-tint-strong px-4 py-3">
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <span className="text-foreground">{s.name}</span>
                    <span className={cn("font-semibold", short ? "text-red-600" : "text-foreground")}>
                      {s.score} / {s.outOf}
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-line">
                    <div className={cn("h-full rounded-full", short ? "bg-red-500" : "bg-brand-500")} style={{ width: `${s.outOf ? (s.score / s.outOf) * 100 : 0}%` }} />
                  </div>
                  {s.minMarks != null && <p className="mt-1 text-xs text-subtle">Minimum {s.minMarks}</p>}
                </div>
              );
            })}
          </div>
          <dl className="mt-5 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <Fact label="Answered" value={`${result.answered} of ${result.outOf}`} />
            <Fact label="Time taken" value={result.minutesTaken != null ? `${result.minutesTaken} min` : "—"} />
            <Fact label="Finished" value={result.finish === "submitted" ? "Submitted" : "Time ran out"} />
            <Fact label="Left the test page" value={`${result.tabSwitches} time${result.tabSwitches === 1 ? "" : "s"}`} warn={result.tabSwitches >= 3} />
          </dl>
          {result.tabSwitches >= 3 && (
            <p className="mt-3 text-xs text-amber-700 dark:text-amber-300">
              Leaving the page several times can mean the candidate looked answers up elsewhere. Check their understanding in the interview.
            </p>
          )}
          {live && paper && (
            <Button size="sm" variant="secondary" className="mt-5" onClick={() => setShowAnswers((v) => !v)}>
              {showAnswers ? "Hide answers" : "Show their answers"}
            </Button>
          )}
          {showAnswers && live && paper && <AnswerReview invite={live} paper={paper} />}
        </Card>
      )}
    </div>
  );
}

function Fact({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div>
      <dt className="text-xs text-subtle">{label}</dt>
      <dd className={cn("font-medium", warn ? "text-amber-700 dark:text-amber-300" : "text-foreground")}>{value}</dd>
    </div>
  );
}

function AnswerReview({ invite, paper }: { invite: ExamInvite; paper: ExamPaper }) {
  const answers = invite.answers ?? {};
  return (
    <ol className="mt-4 space-y-3">
      {paper.questions.map((q, n) => {
        const given = answers[q.id];
        const right = given === q.answer;
        return (
          <li key={q.id} className="rounded-xl border border-line px-4 py-3 text-sm">
            <div className="flex items-start gap-2">
              {right ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" /> : <XCircle className="mt-0.5 size-4 shrink-0 text-red-500" />}
              <div className="min-w-0">
                <p className="text-foreground">
                  <span className="font-semibold">{n + 1}.</span> {q.text}
                </p>
                <p className="mt-1 text-xs text-muted">
                  Their answer: {given != null ? `${LETTERS[given]}. ${q.options[given]}` : "not answered"}
                  {!right && ` · Correct: ${LETTERS[q.answer]}. ${q.options[q.answer]}`}
                </p>
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
