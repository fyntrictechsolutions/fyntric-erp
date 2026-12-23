"use client";

import { collection, query, where } from "firebase/firestore";
import { BookOpen, Calculator, ChevronRight, FileJson, FileSignature, FileText, ListChecks, ReceiptText, ScrollText, Send, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { useProfile } from "@/components/auth/AuthProvider";
import { friendlyError, RecordEditor } from "@/components/resource/RecordEditor";
import { useSettings } from "@/components/settings/SettingsProvider";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { invoicesModule } from "@/config/modules/finance";
import { ESTIMATE_STATUS, estimatesModule } from "@/config/modules/sales";
import { canRead } from "@/config/roles";
import { useLiveQuery, useRecordsWhere } from "@/hooks/useCollection";
import { moduleAccess } from "@/lib/access";
import { db } from "@/lib/firebase";
import { formatCurrency, formatDate } from "@/lib/format";
import { currencyOf } from "@/lib/currency";
import type { BaseRecord } from "@/types";
import { ProposalImportDialog } from "./ProposalImport";
import { createDealDoc, DEAL_KINDS, KINDS, statusLabel, statusTone, type DealContext, type DocKind, type SalesDoc } from "@/lib/salesDocs";
import { IntroPackDialog } from "./ShareDialog";

const ICONS: Record<DocKind, typeof FileText> = { profile: BookOpen, case_study: BookOpen, nda: ShieldCheck, questionnaire: ListChecks, proposal: FileSignature, agreement: ScrollText };

const BUTTON_LABELS: Record<DocKind, string> = { profile: "", case_study: "", nda: "NDA", questionnaire: "Questionnaire", proposal: "Proposal / SOW", agreement: "Agreement" };

function useDocsWhere(field: string, value: string | null | undefined) {
  return useLiveQuery<SalesDoc>(() => (value ? query(collection(db(), "documents"), where(field, "==", value)) : null), `documents:${field}:${value ?? ""}`);
}

type Tone = "green" | "blue" | "neutral" | "amber" | "red" | "violet";

/** One line in the list: a sales document, a quick estimate or an invoice. */
export interface Entry {
  id: string;
  href: string;
  icon: typeof FileText;
  title: string;
  sub: string;
  amount?: unknown;
  currency?: string;
  badge?: { label: string; tone: Tone };
  at: number;
}

const when = (r: BaseRecord, date: unknown) => Number(r.createdAt) || (typeof date === "string" ? new Date(date).getTime() : 0);

export function docEntry(d: SalesDoc): Entry {
  return {
    id: d.id,
    href: `/crm/documents/view?id=${d.id}`,
    icon: ICONS[d.kind],
    title: d.title,
    sub: [KINDS[d.kind].short, d.number, d.version && d.version > 1 ? `Rev. ${d.version}` : null, d.party?.name, formatDate(d.date ?? d.createdAt)].filter(Boolean).join(" · "),
    badge: { label: statusLabel(d), tone: statusTone(d.status) },
    at: Number(d.createdAt) || 0,
  };
}

export function estimateEntry(e: BaseRecord): Entry {
  const st = ESTIMATE_STATUS.find((o) => o.value === e.status);
  return {
    id: `est-${e.id}`,
    href: `/crm/estimates/view?id=${e.id}`,
    icon: Calculator,
    title: e.title ? String(e.title) : `${estimatesModule.singular} ${String(e.estimateNumber ?? "")}`.trim(),
    sub: [estimatesModule.singular, e.estimateNumber, e.leadIdLabel, formatDate(e.issueDate)].filter(Boolean).map(String).join(" · "),
    amount: e.total,
    currency: currencyOf(e),
    badge: st ? { label: st.label, tone: (st.tone ?? "neutral") as Tone } : undefined,
    at: when(e, e.issueDate),
  };
}

const INVOICE_STATUS = invoicesModule.fields.find((f) => f.name === "status")?.options ?? [];

export function invoiceEntry(inv: BaseRecord, showProject = true): Entry {
  const st = INVOICE_STATUS.find((o) => o.value === inv.status);
  return {
    id: `inv-${inv.id}`,
    href: `/finance/invoices/view?id=${inv.id}`,
    icon: ReceiptText,
    title: `Invoice ${String(inv.invoiceNumber ?? "")}`.trim(),
    sub: ["Invoice", inv.clientIdLabel, showProject ? inv.projectIdLabel : null, formatDate(inv.issueDate)].filter(Boolean).map(String).join(" · "),
    amount: inv.total,
    currency: currencyOf(inv),
    badge: st ? { label: st.label, tone: (st.tone ?? "neutral") as Tone } : undefined,
    at: when(inv, inv.issueDate),
  };
}

/** One row of a documents list. */
export function EntryRow({ d }: { d: Entry }) {
  const Icon = d.icon;
  return (
    <li>
      <Link href={d.href} className="flex items-center gap-3 px-5 py-3 hover:bg-tint">
        <Icon className="size-4 shrink-0 text-subtle" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium text-foreground">{d.title}</p>
          <p className="text-xs text-muted">{d.sub}</p>
        </div>
        {d.amount !== undefined && d.amount !== null && <span className="hidden text-sm tabular-nums text-foreground sm:inline">{formatCurrency(d.amount, false, d.currency)}</span>}
        {d.badge && <Badge tone={d.badge.tone}>{d.badge.label}</Badge>}
        <ChevronRight className="size-4 shrink-0 text-subtle" aria-hidden />
      </Link>
    </li>
  );
}

/**
 * Every document for one lead, client or project, newest first: quick estimates, NDA, questionnaire, proposal
 * (with revisions), agreement and invoices, with a button to start each one. Quick estimates belong to the lead
 * (so a client shows its lead's estimates), invoices to the client and project.
 */
export function DealDocuments({ ctx, services = [], intro = false, kinds = DEAL_KINDS }: { ctx: DealContext; services?: string[]; intro?: boolean; kinds?: DocKind[] }) {
  const profile = useProfile();
  const settings = useSettings();
  const router = useRouter();
  const allowed = canRead(profile, "documents");
  const seesEstimates = canRead(profile, "estimates");
  const seesInvoices = canRead(profile, "invoices");
  const byLead = useDocsWhere("leadId", allowed ? ctx.leadId : null);
  const byClient = useDocsWhere("clientId", allowed ? ctx.clientId : null);
  const byProject = useDocsWhere("projectId", allowed ? ctx.projectId : null);
  const estimates = useRecordsWhere("estimates", "leadId", seesEstimates ? ctx.leadId : null);
  const invoices = useRecordsWhere("invoices", ctx.projectId ? "projectId" : "clientId", seesInvoices ? (ctx.projectId ?? ctx.clientId) : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [introOpen, setIntroOpen] = useState(false);
  const [making, setMaking] = useState<"estimate" | "invoice" | "json" | null>(null);
  const canEdit = moduleAccess("documents", profile).isManager;
  const canEstimate = Boolean(ctx.leadId) && moduleAccess(estimatesModule, profile).canCreate;
  const canInvoice = Boolean(ctx.clientId) && moduleAccess(invoicesModule, profile).canCreate;

  const entries = useMemo(() => {
    const all = new Map<string, SalesDoc>();
    // On a project page, documents of the client's other projects are left out.
    for (const d of [...byLead.data, ...byClient.data, ...byProject.data]) if (!ctx.projectId || !d.projectId || d.projectId === ctx.projectId) all.set(d.id, d);
    const list: Entry[] = [...all.values()].map(docEntry);
    for (const e of estimates.data) list.push(estimateEntry(e));
    for (const inv of invoices.data) list.push(invoiceEntry(inv, !ctx.projectId));
    return list.sort((a, b) => b.at - a.at);
  }, [byLead.data, byClient.data, byProject.data, estimates.data, invoices.data, ctx.projectId]);

  if (!allowed && !seesEstimates && !seesInvoices) return null;

  const create = async (kind: DocKind) => {
    setBusy(true);
    setError(null);
    try {
      const id = await createDealDoc(kind, ctx, settings.business, profile);
      router.push(`/crm/documents/view?id=${id}`);
    } catch (e) {
      setError(friendlyError(e));
      setBusy(false);
    }
  };

  const loading = byLead.loading || byClient.loading || byProject.loading || estimates.loading || invoices.loading;
  const anyNew = canEstimate || canInvoice || canEdit;
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-col gap-3 border-b border-line px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-display text-base font-semibold text-foreground">Documents</h2>
          <p className="text-sm text-muted">Quick estimates, NDA, questionnaire, proposal, agreement and invoices for {ctx.party.name || "this client"}.</p>
        </div>
        {canEdit && intro && (
          <Button size="sm" onClick={() => setIntroOpen(true)}>
            <Send className="size-4" /> Send company profile
          </Button>
        )}
      </div>
      {anyNew && (
        <div className="flex flex-wrap gap-2 border-b border-line bg-tint px-5 py-3">
          <span className="self-center text-xs font-medium text-muted">New:</span>
          {canEstimate && (
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => setMaking("estimate")}>
              <Calculator className="size-4" /> {estimatesModule.singular}
            </Button>
          )}
          {canEdit &&
            kinds.map((k) => {
              const Icon = ICONS[k];
              return (
                <Button key={k} size="sm" variant="secondary" disabled={busy} onClick={() => void create(k)}>
                  <Icon className="size-4" /> {BUTTON_LABELS[k]}
                </Button>
              );
            })}
          {canEdit && kinds.includes("proposal") && (
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => setMaking("json")}>
              <FileJson className="size-4" /> Proposal from JSON
            </Button>
          )}
          {canInvoice && (
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => setMaking("invoice")}>
              <ReceiptText className="size-4" /> Invoice
            </Button>
          )}
        </div>
      )}
      {error && <p className="mx-5 mt-3 rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">{error}</p>}
      {entries.length === 0 ? (
        <p className="px-5 py-6 text-sm text-muted">{loading ? "Loading…" : "No documents yet."}</p>
      ) : (
        <ul className="divide-y divide-line">
          {entries.map((d) => <EntryRow key={d.id} d={d} />)}
        </ul>
      )}
      {introOpen && <IntroPackDialog to={{ name: ctx.party.contact || ctx.party.name, phone: ctx.party.phone, email: ctx.party.email }} services={services} onClose={() => setIntroOpen(false)} />}
      {making === "json" && <ProposalImportDialog ctx={ctx} onClose={() => setMaking(null)} />}
      {making === "estimate" && <RecordEditor module={estimatesModule} record={null} preset={{ leadId: ctx.leadId, leadIdLabel: ctx.leadIdLabel }} onClose={() => setMaking(null)} />}
      {making === "invoice" && (
        <RecordEditor
          module={invoicesModule}
          record={null}
          preset={{ clientId: ctx.clientId, clientIdLabel: ctx.clientIdLabel, ...(ctx.projectId ? { projectId: ctx.projectId, projectIdLabel: ctx.projectIdLabel } : {}) }}
          onClose={() => setMaking(null)}
        />
      )}
    </Card>
  );
}
