import { deleteDoc, doc, getDoc, serverTimestamp, setDoc, Timestamp, updateDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { updateRecord } from "@/lib/records";
import type { BaseRecord } from "@/types";

/**
 * Online aptitude tests for candidates.
 *
 * - exams/{id}: a question paper WITH its answer key. Admin and HR only. Papers are imported as JSON from inside
 *   the app and never live in this (public) repository, so the answers can't be looked up.
 * - examInvites/{token}: one candidate's sitting. Anyone holding the link can read it, but it carries only the
 *   questions and options (shuffled for each candidate), never the answers. The candidate can start it once and
 *   save answers only until the time runs out: firestore.rules checks the clock on the server.
 * - The score is worked out on HR's side, from the paper's key, and saved on the candidate as `aptitude`.
 */

export const LETTERS = ["A", "B", "C", "D", "E", "F"];

export interface PaperQuestion {
  id: string;
  section: string;
  text: string;
  /** Code shown in a monospace block under the question. */
  code?: string;
  options: string[];
  /** Index of the correct option. */
  answer: number;
}

export interface PaperSection {
  name: string;
  /** Lowest score in this section that still counts as meeting the cut-off. */
  minMarks?: number;
}

export interface PaperBand {
  /** Lowest total for this band. */
  min: number;
  label: string;
}

export interface ExamPaper extends BaseRecord {
  title: string;
  durationMin: number;
  instructions?: string;
  sections: PaperSection[];
  questions: PaperQuestion[];
  /** Total needed to meet the cut-off. */
  passMark?: number;
  bands?: PaperBand[];
  /** Days a new link stays open before the candidate starts. */
  linkValidDays?: number;
  active?: boolean;
}

/** A question as the candidate sees it: options shuffled, each remembering its original position. */
export interface InviteQuestion {
  id: string;
  section: string;
  text: string;
  code?: string;
  options: { i: number; text: string }[];
}

export type InviteStatus = "invited" | "started" | "submitted";

export interface ExamInvite {
  id: string;
  paperId: string;
  title: string;
  candidateId: string;
  candidateName: string;
  companyName: string;
  durationMin: number;
  instructions: string;
  questions: InviteQuestion[];
  status: InviteStatus;
  expiresAt: Timestamp;
  startedAt?: Timestamp | null;
  submittedAt?: Timestamp | null;
  /** Question id -> original option index. */
  answers: Record<string, number>;
  /** Times the candidate left the test tab or window. */
  tabSwitches: number;
  createdAt: number;
}

/** Saved on the candidate record. */
export interface AptitudeRecord {
  token: string;
  paperId: string;
  paperTitle: string;
  invitedAt: number;
  expiresAt: number;
  result?: AptitudeResult | null;
}

export interface AptitudeResult {
  score: number;
  outOf: number;
  sections: { name: string; score: number; outOf: number; minMarks?: number }[];
  meetsCutoff: boolean;
  band: string | null;
  answered: number;
  tabSwitches: number;
  minutesTaken: number | null;
  /** "submitted" by the candidate, or "timed_out" when the time ran out first. */
  finish: "submitted" | "timed_out";
  finishedAt: number;
}

// ---------- importing a paper ----------

interface RawQuestion {
  section?: unknown;
  text?: unknown;
  code?: unknown;
  options?: unknown;
  answer?: unknown;
}

/** Reads a paper pasted as JSON and checks it. Throws a readable message on the first problem. */
export function parsePaper(json: string): Omit<ExamPaper, "id"> {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new Error("That isn't valid JSON. Paste the whole file, starting with { and ending with }.");
  }
  const title = String(raw.title ?? "").trim();
  if (!title) throw new Error("The paper needs a title.");
  const durationMin = Math.round(Number(raw.durationMin));
  if (!(durationMin >= 1 && durationMin <= 300)) throw new Error("durationMin must be a number of minutes between 1 and 300.");
  if (!Array.isArray(raw.questions) || raw.questions.length === 0) throw new Error("The paper has no questions.");
  if (raw.questions.length > 200) throw new Error("A paper can have at most 200 questions.");

  const questions: PaperQuestion[] = (raw.questions as RawQuestion[]).map((q, n) => {
    const where = `Question ${n + 1}`;
    const text = String(q.text ?? "").trim();
    if (!text) throw new Error(`${where} has no text.`);
    if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > LETTERS.length) throw new Error(`${where} needs 2 to ${LETTERS.length} options.`);
    const options = q.options.map((o) => String(o ?? "").trim());
    if (options.some((o) => !o)) throw new Error(`${where} has an empty option.`);
    const answer = typeof q.answer === "string" ? LETTERS.indexOf(q.answer.trim().toUpperCase()) : Number(q.answer);
    if (!Number.isInteger(answer) || answer < 0 || answer >= options.length) throw new Error(`${where}: answer must be one of ${LETTERS.slice(0, options.length).join(", ")}.`);
    return { id: `q${n + 1}`, section: String(q.section ?? "General").trim() || "General", text, ...(q.code ? { code: String(q.code) } : {}), options, answer };
  });

  const named = Array.isArray(raw.sections) ? (raw.sections as Record<string, unknown>[]) : [];
  const sectionNames = [...new Set(questions.map((q) => q.section))];
  const sections: PaperSection[] = sectionNames.map((name) => {
    const s = named.find((x) => String(x.name ?? "") === name);
    const min = s && s.minMarks != null ? Number(s.minMarks) : undefined;
    return min != null && Number.isFinite(min) ? { name, minMarks: min } : { name };
  });

  const bands = Array.isArray(raw.bands)
    ? (raw.bands as Record<string, unknown>[])
        .map((b) => ({ min: Number(b.min), label: String(b.label ?? "").trim() }))
        .filter((b) => Number.isFinite(b.min) && b.label)
        .sort((a, b) => b.min - a.min)
    : [];
  const passMark = raw.passMark != null && Number.isFinite(Number(raw.passMark)) ? Number(raw.passMark) : undefined;
  const linkValidDays = raw.linkValidDays != null ? Math.max(1, Math.min(60, Math.round(Number(raw.linkValidDays)) || 7)) : 7;

  return {
    title,
    durationMin,
    instructions: String(raw.instructions ?? "").trim(),
    sections,
    questions,
    ...(passMark != null ? { passMark } : {}),
    bands,
    linkValidDays,
    active: true,
  };
}

// ---------- creating a candidate's link ----------

const newToken = () => {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(36).padStart(2, "0")).join("").slice(0, 32);
};

function shuffled<T>(items: T[]): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export const examUrl = (token: string) => `${typeof window === "undefined" ? "" : window.location.origin}/exam?t=${token}`;

/**
 * Publishes the candidate's sitting and links it from their record. Sections stay in order; questions inside a
 * section and the options of each question are shuffled, so neighbours don't get the same paper.
 */
export async function createExamInvite(paper: ExamPaper, candidate: BaseRecord, companyName: string): Promise<string> {
  const token = newToken();
  const order = paper.sections.map((s) => s.name);
  const questions: InviteQuestion[] = order.flatMap((name) =>
    shuffled(paper.questions.filter((q) => q.section === name)).map((q) => ({
      id: q.id,
      section: q.section,
      text: q.text,
      ...(q.code ? { code: q.code } : {}),
      options: shuffled(q.options.map((text, i) => ({ i, text }))),
    })),
  );
  const now = Date.now();
  const expires = now + (paper.linkValidDays ?? 7) * 864e5;
  await setDoc(doc(db(), "examInvites", token), {
    paperId: paper.id,
    title: paper.title,
    candidateId: candidate.id,
    candidateName: String(candidate.fullName ?? ""),
    companyName,
    durationMin: Math.round(paper.durationMin),
    instructions: paper.instructions ?? "",
    questions,
    status: "invited",
    expiresAt: Timestamp.fromMillis(expires),
    startedAt: null,
    submittedAt: null,
    answers: {},
    tabSwitches: 0,
    createdAt: now,
  });
  const record: AptitudeRecord = { token, paperId: paper.id, paperTitle: paper.title, invitedAt: now, expiresAt: expires, result: null };
  await updateRecord("candidates", candidate.id, { aptitude: record, aptitudeScore: "Link sent" });
  return token;
}

/** Withdraws the link (the candidate can no longer open it) and clears the test from the candidate. */
export async function cancelExamInvite(candidate: BaseRecord) {
  const apt = candidate.aptitude as AptitudeRecord | undefined;
  if (apt?.token) await deleteDoc(doc(db(), "examInvites", apt.token)).catch(() => undefined);
  await updateRecord("candidates", candidate.id, { aptitude: null, aptitudeScore: null });
}

// ---------- the candidate's side (no sign-in) ----------

export async function readInvite(token: string): Promise<ExamInvite | null> {
  const snap = await getDoc(doc(db(), "examInvites", token));
  return snap.exists() ? ({ id: snap.id, ...snap.data() } as ExamInvite) : null;
}

export async function startExam(token: string) {
  await updateDoc(doc(db(), "examInvites", token), { status: "started", startedAt: serverTimestamp() });
}

export async function saveAnswers(token: string, answers: Record<string, number>, tabSwitches: number) {
  await updateDoc(doc(db(), "examInvites", token), { answers, tabSwitches });
}

export async function submitExam(token: string, answers: Record<string, number>, tabSwitches: number) {
  await updateDoc(doc(db(), "examInvites", token), { answers, tabSwitches, status: "submitted", submittedAt: serverTimestamp() });
}

/** When the time runs out, in milliseconds since 1970 (server clock). */
export function deadlineOf(invite: Pick<ExamInvite, "startedAt" | "durationMin">): number | null {
  return invite.startedAt ? invite.startedAt.toMillis() + invite.durationMin * 60_000 : null;
}

// ---------- scoring (HR side) ----------

/** The finished result, or null while the candidate still has time. */
export function gradeInvite(invite: ExamInvite, paper: ExamPaper, now = Date.now()): AptitudeResult | null {
  const deadline = deadlineOf(invite);
  const finished = invite.status === "submitted" || (deadline != null && now > deadline + 60_000);
  if (!finished) return null;

  const answers = invite.answers ?? {};
  const sections = paper.sections.map((s) => {
    const qs = paper.questions.filter((q) => q.section === s.name);
    return { name: s.name, outOf: qs.length, score: qs.filter((q) => answers[q.id] === q.answer).length, ...(s.minMarks != null ? { minMarks: s.minMarks } : {}) };
  });
  const score = sections.reduce((t, s) => t + s.score, 0);
  const outOf = paper.questions.length;
  const meetsCutoff = (paper.passMark == null || score >= paper.passMark) && sections.every((s) => s.minMarks == null || s.score >= s.minMarks);
  const band = (paper.bands ?? []).find((b) => score >= b.min)?.label ?? null;
  const end = invite.submittedAt?.toMillis() ?? deadline ?? now;
  const started = invite.startedAt?.toMillis();
  return {
    score,
    outOf,
    sections,
    meetsCutoff,
    band,
    answered: Object.keys(answers).length,
    tabSwitches: invite.tabSwitches ?? 0,
    minutesTaken: started ? Math.max(0, Math.round((Math.min(end, deadline ?? end) - started) / 60_000)) : null,
    finish: invite.status === "submitted" ? "submitted" : "timed_out",
    finishedAt: end,
  };
}

/** Saves the score on the candidate (shown in the Hiring list). */
export async function saveResult(candidate: BaseRecord, result: AptitudeResult) {
  const apt = candidate.aptitude as AptitudeRecord;
  await updateRecord("candidates", candidate.id, { aptitude: { ...apt, result }, aptitudeScore: `${result.score} / ${result.outOf}` });
}
