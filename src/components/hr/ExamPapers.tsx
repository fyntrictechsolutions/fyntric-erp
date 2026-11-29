"use client";

import { collection, doc } from "firebase/firestore";
import { CheckCircle2, ClipboardCheck, FileUp, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useProfile } from "@/components/auth/AuthProvider";
import { BackLink, DetailGrid, Loading, NotFound, WithRecordId } from "@/components/common/DetailShell";
import { NoAccess } from "@/components/resource/ModulePage";
import { friendlyError } from "@/components/resource/RecordEditor";
import { Badge } from "@/components/ui/Badge";
import { Button, buttonClasses } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { inputClasses, labelClasses } from "@/components/ui/fieldStyles";
import { Modal } from "@/components/ui/Modal";
import { PageHeader } from "@/components/ui/PageHeader";
import { canRead, permissionFor } from "@/config/roles";
import { useModuleRecords, useRecord } from "@/hooks/useCollection";
import { loggedAdd, loggedDelete, loggedUpdate } from "@/lib/audit";
import { cn } from "@/lib/cn";
import { LETTERS, parsePaper, type ExamPaper } from "@/lib/exams";
import { db } from "@/lib/firebase";
import { formatDate } from "@/lib/format";

const SAMPLE = `{
  "title": "Internship Aptitude Test - Set A",
  "durationMin": 60,
  "passMark": 30,
  "instructions": "Answer every question. There is no negative marking.",
  "sections": [{ "name": "Quantitative Aptitude", "minMarks": 4 }],
  "bands": [{ "min": 40, "label": "Excellent" }, { "min": 30, "label": "Good" }],
  "questions": [
    {
      "section": "Quantitative Aptitude",
      "text": "What is 12% of 50,000?",
      "options": ["6,000", "5,000", "6,500", "4,800"],
      "answer": "A"
    }
  ]
}`;

/** The Test papers button at the top of the Hiring page, for people who manage papers. */
export function TestPapersLink() {
  const profile = useProfile();
  if (!canRead(profile.role, "exams")) return null;
  return (
    <Link href="/hr/hiring/tests" className={buttonClasses("secondary")}>
      <ClipboardCheck className="size-4" aria-hidden /> Test papers
    </Link>
  );
}

/** Hiring > Test papers: the question papers used for candidates' online aptitude tests. */
export function ExamPapersPage() {
  const profile = useProfile();
  const { data, loading, allowed } = useModuleRecords<ExamPaper>("exams", profile);
  const [importing, setImporting] = useState(false);
  if (!allowed) return <NoAccess />;
  const canCreate = permissionFor(profile.role, "exams").create;

  return (
    <div className="animate-fade-up">
      <BackLink href="/hr/hiring" label="Hiring" />
      <PageHeader
        title="Test papers"
        description="Question papers for online aptitude tests. Send a test to a candidate from the Aptitude test tab on their page."
        actions={
          canCreate && (
            <Button onClick={() => setImporting(true)}>
              <FileUp className="size-4" /> Import a paper
            </Button>
          )
        }
      />
      {loading ? (
        <Loading />
      ) : data.length === 0 ? (
        <Card>
          <EmptyState icon={ClipboardCheck} title="No question papers yet" description="Import a paper (questions with their answer key) to start sending online tests." />
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {data.map((p) => (
            <Link key={p.id} href={`/hr/hiring/tests/view?id=${p.id}`} className="block">
              <Card className="h-full p-5 transition-colors hover:border-brand-500/50">
                <div className="flex items-start justify-between gap-3">
                  <p className="font-medium text-foreground">{p.title}</p>
                  {p.active === false ? <Badge>Not in use</Badge> : <Badge tone="green">In use</Badge>}
                </div>
                <p className="mt-2 text-sm text-muted">
                  {p.questions?.length ?? 0} questions · {p.durationMin} minutes{p.passMark != null ? ` · cut-off ${p.passMark}` : ""}
                </p>
                <p className="mt-1 text-xs text-subtle">{(p.sections ?? []).map((s) => s.name).join(" · ")}</p>
              </Card>
            </Link>
          ))}
        </div>
      )}
      {importing && <ImportPaper onClose={() => setImporting(false)} />}
    </div>
  );
}

function ImportPaper({ onClose, paper }: { onClose: () => void; paper?: ExamPaper }) {
  const profile = useProfile();
  const router = useRouter();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const readFile = async (file: File | undefined) => {
    if (file) setText(await file.text());
  };

  const save = async () => {
    setError(null);
    let parsed;
    try {
      parsed = parsePaper(text);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return;
    }
    setSaving(true);
    try {
      const now = Date.now();
      if (paper) {
        await loggedUpdate(doc(db(), "exams", paper.id), { ...parsed, active: paper.active ?? true, updatedAt: now }, "Paper replaced from JSON");
        onClose();
      } else {
        const ref = await loggedAdd(collection(db(), "exams"), { ...parsed, userId: profile.id, userName: profile.displayName, createdBy: profile.id, createdAt: now, updatedAt: now });
        router.push(`/hr/hiring/tests/view?id=${ref.id}`);
      }
    } catch (e) {
      setError(friendlyError(e));
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      wide
      title={paper ? "Replace questions" : "Import a question paper"}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving || !text.trim()}>
            {saving ? "Saving…" : paper ? "Replace" : "Import"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-muted">
          Choose the paper&apos;s .json file or paste its contents. The answer key is saved only here, where Admin and HR can see it; candidates never receive it.
          {paper && " Links already sent keep their questions; new links use the replaced paper."}
        </p>
        <div>
          <label className={labelClasses} htmlFor="paper-file">
            File
          </label>
          <input id="paper-file" type="file" accept=".json,application/json" onChange={(e) => readFile(e.target.files?.[0])} className="text-sm text-muted" />
        </div>
        <div>
          <label className={labelClasses} htmlFor="paper-json">
            Or paste JSON
          </label>
          <textarea id="paper-json" rows={12} value={text} onChange={(e) => setText(e.target.value)} className={cn(inputClasses, "font-mono text-xs")} placeholder={SAMPLE} />
          <p className="mt-1 text-xs text-subtle">answer can be a letter (A, B, C…) or the option&apos;s position from 0. sections, passMark, bands and linkValidDays (default 7) are optional.</p>
        </div>
        {error && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">{error}</p>}
      </div>
    </Modal>
  );
}

export function ExamPaperDetailPage() {
  const profile = useProfile();
  if (!canRead(profile.role, "exams")) return <NoAccess />;
  return <WithRecordId>{(id) => <ExamPaperDetail id={id} />}</WithRecordId>;
}

function ExamPaperDetail({ id }: { id: string }) {
  const profile = useProfile();
  const router = useRouter();
  const { data: paper, loading } = useRecord<ExamPaper>("exams", id);
  const [replacing, setReplacing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [showAnswers, setShowAnswers] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (loading) return <Loading />;
  if (!paper) return <NotFound what="question paper" />;
  const perm = permissionFor(profile.role, "exams");
  const canEdit = perm.update === "all";

  const setActive = async (active: boolean) => {
    try {
      await loggedUpdate(doc(db(), "exams", id), { active, updatedAt: Date.now() });
    } catch (e) {
      setError(friendlyError(e));
    }
  };
  const remove = async () => {
    try {
      await loggedDelete(doc(db(), "exams", id));
      router.push("/hr/hiring/tests");
    } catch (e) {
      setError(friendlyError(e));
    }
  };

  const sections = paper.sections ?? [];
  // Questions are numbered in section order, as on the printed paper.
  const numberOf = new Map(sections.flatMap((s) => paper.questions.filter((q) => q.section === s.name)).map((q, i) => [q.id, i + 1]));

  return (
    <div className="animate-fade-up">
      <BackLink href="/hr/hiring/tests" label="All test papers" />
      <PageHeader
        title={paper.title}
        description={`${paper.questions.length} questions · ${paper.durationMin} minutes`}
        actions={
          canEdit && (
            <>
              <Button variant="secondary" onClick={() => setActive(paper.active === false)}>
                {paper.active === false ? "Put in use" : "Stop using"}
              </Button>
              <Button variant="secondary" onClick={() => setReplacing(true)}>
                <FileUp className="size-4" /> Replace questions
              </Button>
              {perm.delete === "all" && (
                <Button variant="danger" onClick={() => setConfirmDelete(true)} aria-label="Delete paper">
                  <Trash2 className="size-4" />
                </Button>
              )}
            </>
          )
        }
      />
      {error && <p className="mb-4 rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">{error}</p>}
      {confirmDelete && (
        <Card className="mb-4 flex flex-wrap items-center justify-between gap-3 border-red-500/40 p-4">
          <p className="text-sm text-foreground">Delete this paper? Tests already finished keep their scores, but tests still open can no longer be scored.</p>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setConfirmDelete(false)}>
              Keep it
            </Button>
            <Button variant="danger" onClick={remove}>
              Delete
            </Button>
          </div>
        </Card>
      )}

      <Card className="mb-6 p-5 sm:p-6">
        <DetailGrid
          items={[
            { label: "Duration", value: `${paper.durationMin} minutes` },
            { label: "Cut-off", value: paper.passMark != null ? `${paper.passMark} of ${paper.questions.length}` : "Not set" },
            { label: "Link valid for", value: `${paper.linkValidDays ?? 7} days before starting` },
            { label: "Sections", wide: true, value: sections.map((s) => `${s.name} (${paper.questions.filter((q) => q.section === s.name).length}${s.minMarks != null ? `, min ${s.minMarks}` : ""})`).join(" · ") },
            ...(paper.bands?.length ? [{ label: "Bands", wide: true, value: paper.bands.map((b) => `${b.label}: ${b.min}+`).join(" · ") }] : []),
            ...(paper.instructions ? [{ label: "Instructions for candidates", wide: true, value: <span className="whitespace-pre-line">{paper.instructions}</span> }] : []),
            { label: "Updated", value: formatDate(paper.updatedAt) },
          ]}
        />
      </Card>

      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="font-display text-lg font-semibold text-foreground">Questions</h2>
        <Button size="sm" variant="secondary" onClick={() => setShowAnswers((v) => !v)}>
          {showAnswers ? "Hide answers" : "Show answers"}
        </Button>
      </div>
      <div className="space-y-6">
        {sections.map((s) => (
          <Card key={s.name} className="p-5 sm:p-6">
            <p className="mb-4 text-sm font-semibold text-accent">{s.name}</p>
            <ol className="space-y-4">
              {paper.questions
                .filter((q) => q.section === s.name)
                .map((q) => {
                  const n = numberOf.get(q.id);
                  return (
                    <li key={q.id} className="text-sm">
                      <p className="whitespace-pre-line text-foreground">
                        <span className="mr-1 font-semibold">{n}.</span>
                        {q.text}
                      </p>
                      {q.code && <pre className="mt-2 overflow-x-auto rounded-lg bg-tint-strong px-3 py-2 font-mono text-xs text-foreground">{q.code}</pre>}
                      <ul className="mt-2 grid gap-1 sm:grid-cols-2">
                        {q.options.map((o, i) => (
                          <li key={i} className={cn("flex items-start gap-1.5 text-muted", showAnswers && i === q.answer && "font-medium text-emerald-700 dark:text-emerald-300")}>
                            <span className="font-medium">{LETTERS[i]}.</span> {o}
                            {showAnswers && i === q.answer && <CheckCircle2 className="mt-0.5 size-4 shrink-0" />}
                          </li>
                        ))}
                      </ul>
                    </li>
                  );
                })}
            </ol>
          </Card>
        ))}
      </div>
      {replacing && <ImportPaper paper={paper} onClose={() => setReplacing(false)} />}
    </div>
  );
}
