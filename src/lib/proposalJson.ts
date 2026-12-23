import { CURRENCIES, currencyOf } from "@/lib/currency";
import { collection } from "firebase/firestore";
import { docNumber } from "@/config/modules/options";
import { loggedAdd } from "@/lib/audit";
import { db } from "@/lib/firebase";
import { todayISO } from "@/lib/format";
import type { UserProfile } from "@/types";
import {
  addDays,
  DEFAULT_AMC,
  DEFAULT_COST_BLOCKS,
  DEFAULT_FACTS,
  DEFAULT_MILESTONES,
  DEFAULT_SUBTITLE,
  defaultSections,
  KINDS,
  reviseProposal,
  type CostBlock,
  type CostRow,
  type DealContext,
  type DocFields,
  type Fact,
  type Milestone,
  type SalesDoc,
  type Section,
} from "@/lib/salesDocs";

/**
 * Proposal / SOW as JSON, so an AI tool can write the whole proposal and the ERP can store it as a normal,
 * editable proposal (with its number, revisions and history). The format is "fyntric-proposal", version 1:
 *
 * {
 *   "format": "fyntric-proposal", "version": 1,
 *   "title": "...", "subtitle": "...", "date": "YYYY-MM-DD", "validUntil": "YYYY-MM-DD", "revisionNote": "...",
 *   "client": { "name", "contact", "address", "email", "phone" },          // optional: the lead/client fills it
 *   "facts": [{ "label", "value" }],                                        // key details box under the title
 *   "sections": [{ "heading", "body" }],                                    // body uses the light formatting below
 *   "pricing": "hourly" | "fixed",
 *   "costBlocks": [{ "title", "summary", "rate", "amc", "rows": [{ "task", "hours", "rate"? } | { "heading" }],
 *                    "milestones": [{ "label", "percent" }] }],             // hourly pricing
 *   "totalPrice": 0, "milestones": [{ "label", "percent" }],               // fixed pricing
 *   "currency": "INR",                                                      // optional: INR, USD, AED, SAR, QAR, KWD, OMR, BHD, EUR, GBP
 *   "amcPercent": 15, "showPaymentMethods": true,
 *   "discount": { "type": "amount" | "percent", "value": 0, "note": "" }       // optional
 * }
 *
 * Section bodies: blank line = new paragraph, "- " bullets, "1. " numbered, "## " sub-heading, "| a | b |" table
 * rows (first row is the header), "> " note, **bold**, "[price]" on its own line places the price table.
 * {total}, {amcAmount}, {amcPercent}, {amcBase}, {rate} and {validDays} are filled in from the pricing.
 * docs/proposal-json.md has the same description for people.
 */

export const PROPOSAL_FORMAT = "fyntric-proposal";
export const PROPOSAL_FORMAT_VERSION = 1;

export interface ProposalJson {
  format: typeof PROPOSAL_FORMAT;
  version: number;
  title: string;
  subtitle?: string;
  date?: string;
  validUntil?: string;
  revisionNote?: string;
  client?: { name?: string; contact?: string; address?: string; email?: string; phone?: string };
  facts?: Fact[];
  sections: Section[];
  pricing: "hourly" | "fixed";
  costBlocks?: (Omit<CostBlock, "rows"> & { rows: (CostRow | { heading: string })[] })[];
  totalPrice?: number | null;
  milestones?: Milestone[];
  amcPercent?: number;
  /** Currency of every amount: INR (default), USD, AED, SAR, QAR, KWD, OMR, BHD, EUR or GBP. */
  currency?: string;
  showPaymentMethods?: boolean;
  /** Optional discount on the final amount. */
  discount?: { type: "amount" | "percent"; value: number; note?: string } | null;
}

/** A full example in the format, built from the standard proposal wording. */
export function exampleProposal(): ProposalJson {
  const date = todayISO();
  return {
    format: PROPOSAL_FORMAT,
    version: PROPOSAL_FORMAT_VERSION,
    title: "Proposal: Multi-vendor e-commerce app",
    subtitle: `${DEFAULT_SUBTITLE} · Android & iOS`,
    date,
    validUntil: addDays(date, 15),
    revisionNote: "",
    client: { name: "Client company name", contact: "Contact person", address: "City, State", email: "client@example.com", phone: "+91 90000 00000" },
    facts: DEFAULT_FACTS.map((f) => (/location/i.test(f.label) ? { ...f, value: "Kozhikode, Kerala" } : f)),
    sections: defaultSections("proposal").map((s) => ({ heading: s.heading, body: s.body.replace(/\{client\}/g, "the Client").replace(/\{company\}/g, "Fyntric Tech").replace(/\{projectOr\}/g, "the multi-vendor e-commerce app") })),
    pricing: "hourly",
    costBlocks: DEFAULT_COST_BLOCKS.map((b) => ({ ...b, rows: b.rows.map((r) => (r.heading ? { heading: r.task } : { task: r.task, hours: r.hours ?? 0 })) })),
    amcPercent: DEFAULT_AMC,
    currency: "INR",
    showPaymentMethods: true,
    discount: null,
  };
}

/** Instructions to paste into an AI tool (ChatGPT, Claude, Gemini…) with the requirements, to get a proposal back as JSON. */
export function aiPrompt(companyName: string) {
  return `You write proposals (Scope of Work & Commercial Quotation) for ${companyName}, a software development company in Kozhikode, Kerala, India.

Write a complete proposal for the requirement I describe below, and reply with ONE JSON object only (no text before or after it, no code fences), in this exact format: "${PROPOSAL_FORMAT}", version ${PROPOSAL_FORMAT_VERSION}.

Rules:
- Keep every key shown in the example. Dates are "YYYY-MM-DD". Amounts are plain numbers (no commas or currency signs) in the "currency" given: "INR" unless I say the client pays in another currency (${CURRENCIES.map((c) => c.code).join(", ")}).
- "sections": keep the same headings and order as the example unless the requirement needs otherwise. Rewrite each body for this project: real features, deliverables, timeline and assumptions. Leave nothing as "…".
- Section body formatting: blank line between paragraphs, "- " bullets, "1. " numbered steps, "## " sub-headings, "| a | b |" table rows (first row is the header), "> " for a note, **bold**. Use \\n for new lines inside the JSON strings.
- Keep "[price]" on its own line in the "Project investment" section: the ERP draws the price table there. Keep the {rate}, {amcPercent}, {amcAmount}, {amcBase} and {validDays} placeholders as they are: the ERP fills them from the pricing.
- "pricing": "hourly". "costBlocks": the first block is the development work ("amc": true) with task-wise estimated hours at ₹650/hr (or that rate converted to the currency used); rows with only "heading" are group headings like "A. UI/UX design". Add another block only for a separate service (for example data upload at ₹250/hr, "amc": false). Each block's "milestones" percents add up to 100.
- For a fixed price instead, set "pricing": "fixed", give "totalPrice" and "milestones" (adding up to 100), and leave out "costBlocks".
- "discount": null unless I ask for one; then { "type": "amount" (in the currency) or "percent", "value": number, "note": reason }.
- "client": fill in what I give you; leave a field "" if you don't know it.

Example of the format:
${JSON.stringify(exampleProposal(), null, 2)}

My requirement:
`;
}

// ---------- Reading it back ----------

const str = (v: unknown) => (typeof v === "string" ? v : v === undefined || v === null ? "" : String(v));
const num = (v: unknown) => {
  if (v === undefined || v === null || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v ?? "").replace(/[,₹\s]/g, ""));
  return Number.isFinite(n) ? n : null;
};
const isoDate = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

function milestones(v: unknown, where: string, problems: string[]): Milestone[] | null {
  if (v === undefined || v === null) return null;
  if (!Array.isArray(v)) {
    problems.push(`${where}: "milestones" should be a list.`);
    return null;
  }
  const list = v.map((m) => ({ label: str((m as Milestone)?.label), percent: num((m as Milestone)?.percent) ?? 0 })).filter((m) => m.label);
  const sum = list.reduce((t, m) => t + m.percent, 0);
  if (list.length && Math.round(sum) !== 100) problems.push(`${where}: milestones add up to ${sum}%, not 100%.`);
  return list;
}

/**
 * Checks pasted or uploaded JSON and turns it into a proposal's fields. Throws with a readable message when it
 * can't be used; `notes` lists smaller problems worth a look after importing.
 */
export function parseProposalJson(text: string): { fields: Partial<DocFields>; client: ProposalJson["client"]; notes: string[] } {
  let raw: unknown;
  // AI tools often wrap JSON in ``` fences or add a line before it.
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  try {
    raw = JSON.parse(start >= 0 && end > start ? trimmed.slice(start, end + 1) : trimmed);
  } catch (e) {
    throw new Error(`This isn't valid JSON (${e instanceof Error ? e.message : "parse error"}). Ask the AI tool to reply with the JSON object only.`);
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Expected one JSON object for the proposal.");
  const j = raw as Partial<ProposalJson> & Record<string, unknown>;
  if (j.format !== undefined && j.format !== PROPOSAL_FORMAT) throw new Error(`This JSON is in the "${str(j.format)}" format, not "${PROPOSAL_FORMAT}".`);
  if (j.version !== undefined && Number(j.version) > PROPOSAL_FORMAT_VERSION) throw new Error(`This JSON is format version ${j.version}; this ERP reads up to version ${PROPOSAL_FORMAT_VERSION}.`);

  const notes: string[] = [];
  if (!Array.isArray(j.sections) || !j.sections.length) throw new Error('The JSON has no "sections" (the proposal\'s text).');
  const sections = j.sections
    .map((s) => ({ heading: str((s as Section)?.heading).trim(), body: str((s as Section)?.body) }))
    .filter((s) => s.heading || s.body.trim());
  if (!sections.length) throw new Error('Every section in "sections" is empty.');
  if (sections.some((s) => /…|\.\.\.$/.test(s.body))) notes.push("Some sections still have \"…\" placeholders to fill in.");

  let costBlocks: CostBlock[] | undefined;
  if (Array.isArray(j.costBlocks) && j.costBlocks.length) {
    costBlocks = j.costBlocks.map((b, i) => {
      const where = `Cost block ${i + 1}${b?.title ? ` (${b.title})` : ""}`;
      const rate = num(b?.rate);
      if (rate === null || rate <= 0) notes.push(`${where}: no hourly rate.`);
      const rows: CostRow[] = (Array.isArray(b?.rows) ? b.rows : []).map((r) => {
        const row = r as CostRow & { heading?: unknown };
        if (typeof row.heading === "string") return { task: row.heading, heading: true };
        if (row.heading === true) return { task: str(row.task), heading: true };
        const out: CostRow = { task: str(row.task), hours: num(row.hours) ?? 0 };
        const own = num(row.rate);
        if (own !== null && own !== rate) out.rate = own;
        return out;
      });
      if (!rows.some((r) => !r.heading)) notes.push(`${where}: no tasks with hours.`);
      return {
        title: str(b?.title) || (i === 0 ? "Development" : `Service ${i + 1}`),
        summary: str(b?.summary) || str(b?.title),
        rate: rate ?? 0,
        amc: b?.amc === undefined ? i === 0 : Boolean(b.amc),
        rows,
        milestones: milestones(b?.milestones, where, notes) ?? (i === 0 ? DEFAULT_MILESTONES : [{ label: `${str(b?.title) || "Service"}: on completion`, percent: 100 }]),
      };
    });
  }
  const pricing: "hourly" | "fixed" = j.pricing === "fixed" || (!costBlocks && j.pricing !== "hourly") ? "fixed" : "hourly";
  if (pricing === "hourly" && !costBlocks) throw new Error('"pricing" is "hourly" but there are no "costBlocks" with task-wise hours.');
  const totalPrice = num(j.totalPrice);
  if (pricing === "fixed" && totalPrice === null) notes.push("Fixed pricing without a \"totalPrice\": type the total in after importing.");

  if (typeof j.currency === "string" && j.currency.trim() && !CURRENCIES.some((c) => c.code === j.currency!.trim().toUpperCase()))
    notes.push(`Currency "${j.currency}" isn't one the ERP knows, so the proposal is in INR. Change it in Edit if needed.`);
  const date = isoDate(j.date) ?? todayISO();
  const facts = Array.isArray(j.facts) ? j.facts.map((f) => ({ label: str((f as Fact)?.label), value: str((f as Fact)?.value) })).filter((f) => f.label) : DEFAULT_FACTS;
  const fields: Partial<DocFields> = {
    title: str(j.title).trim() || "Proposal and statement of work",
    subtitle: str(j.subtitle) || DEFAULT_SUBTITLE,
    date,
    validUntil: isoDate(j.validUntil) ?? addDays(date, 15),
    revisionNote: str(j.revisionNote),
    facts,
    sections,
    pricing,
    costBlocks: costBlocks ?? [],
    totalPrice: pricing === "fixed" ? totalPrice : null,
    milestones: milestones(j.milestones, "Milestones", notes) ?? DEFAULT_MILESTONES,
    amcPercent: num(j.amcPercent) ?? DEFAULT_AMC,
    currency: currencyOf({ currency: typeof j.currency === "string" ? j.currency.trim().toUpperCase() : undefined }),
    showPaymentMethods: j.showPaymentMethods === undefined ? true : Boolean(j.showPaymentMethods),
    discountType: j.discount && typeof j.discount === "object" && j.discount.type === "percent" ? "percent" : "amount",
    discountValue: j.discount && typeof j.discount === "object" && (num(j.discount.value) ?? 0) > 0 ? num(j.discount.value) : null,
    discountNote: j.discount && typeof j.discount === "object" ? str(j.discount.note) : "",
  };
  const c = j.client && typeof j.client === "object" ? j.client : undefined;
  const client = c ? { name: str(c.name), contact: str(c.contact), address: str(c.address), email: str(c.email), phone: str(c.phone) } : undefined;
  return { fields, client, notes };
}

/** Saves an imported proposal for this lead, client or project as a new draft (revision 1). Returns its id. */
export async function importProposal(parsed: ReturnType<typeof parseProposalJson>, ctx: DealContext, profile: UserProfile): Promise<string> {
  const now = Date.now();
  // The lead's or client's own details win; the JSON fills the gaps.
  const party = { ...Object.fromEntries(Object.entries(parsed.client ?? {}).filter(([, v]) => v)), ...Object.fromEntries(Object.entries(ctx.party).filter(([, v]) => v)) } as DealContext["party"];
  const ref = await loggedAdd(collection(db(), "documents"), {
    kind: "proposal",
    number: docNumber(KINDS.proposal.prefix),
    status: "draft",
    party: { ...party, name: party.name ?? "" },
    leadId: ctx.leadId ?? null,
    leadIdLabel: ctx.leadIdLabel ?? null,
    clientId: ctx.clientId ?? null,
    clientIdLabel: ctx.clientIdLabel ?? null,
    projectId: ctx.projectId ?? null,
    projectIdLabel: ctx.projectIdLabel ?? null,
    version: 1,
    previousId: null,
    items: [],
    importedFrom: "json",
    ...parsed.fields,
    userId: profile.id,
    userName: profile.displayName,
    createdBy: profile.id,
    createdAt: now,
    updatedAt: now,
  });
  return ref.id;
}

/**
 * Saves an imported proposal as the next revision of an existing one: same number, client and links, the JSON's
 * content. The current version is marked replaced, as with New revision. Returns the new revision's id.
 */
export async function importAsRevision(parsed: ReturnType<typeof parseProposalJson>, current: SalesDoc, profile: UserProfile): Promise<string> {
  // The proposal's own client details win; the JSON fills the gaps.
  const party = { ...Object.fromEntries(Object.entries(parsed.client ?? {}).filter(([, v]) => v)), ...Object.fromEntries(Object.entries(current.party ?? {}).filter(([, v]) => v)) } as SalesDoc["party"];
  return reviseProposal(current, profile, {
    ...parsed.fields,
    party: { ...party, name: party?.name ?? "" },
    // The price now comes from the JSON, not from a quick estimate.
    items: [],
    estimateId: null,
    estimateNumber: null,
    importedFrom: "json",
  } as Partial<SalesDoc>);
}
