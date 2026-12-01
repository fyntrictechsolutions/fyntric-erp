"use client";

import { collection, doc } from "firebase/firestore";
import { ArrowDownLeft, ArrowUpRight, Download, Landmark, PiggyBank, Plus, Search, Users, Wallet, X } from "lucide-react";
import { useMemo, useState } from "react";
import { useProfile } from "@/components/auth/AuthProvider";
import { AdminDeleteButton } from "@/components/common/AdminDeleteButton";
import { Loading, Tabs } from "@/components/common/DetailShell";
import { StatCard } from "@/components/dashboard/StatCard";
import { NoAccess } from "@/components/resource/ModulePage";
import { friendlyError } from "@/components/resource/RecordEditor";
import { useSettings } from "@/components/settings/SettingsProvider";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { inputClasses, labelClasses } from "@/components/ui/fieldStyles";
import { Modal } from "@/components/ui/Modal";
import { PageHeader } from "@/components/ui/PageHeader";
import { canRead } from "@/config/roles";
import { useLiveQuery, useModuleRecords } from "@/hooks/useCollection";
import { loggedUpdate } from "@/lib/audit";
import { cn } from "@/lib/cn";
import { db } from "@/lib/firebase";
import { formatCurrency, formatDate, todayISO } from "@/lib/format";
import {
  byDateDesc,
  nextInvestorNo,
  sharePct,
  summarize,
  totals,
  WITHDRAWAL_KINDS,
  type InvestmentRecord,
  type InvestorSummary,
  type WithdrawalKind,
  type WithdrawalRecord,
} from "@/lib/investments";
import { createRecord, deleteRecord, updateRecord } from "@/lib/records";
import type { BaseRecord, UserProfile } from "@/types";

type Tab = "investors" | "investments" | "withdrawals";
type Kind = "investment" | "withdrawal";
type Person = BaseRecord & UserProfile;
type Editing = { kind: Kind; record: InvestmentRecord | WithdrawalRecord | null };

/**
 * Investments and withdrawals (profit or capital). Only admins and investors open it; only admins record.
 * Records carry the investor ID alone, so an investor sees the others as "Investor FTI-00x" without their references or notes.
 */
export function Investments() {
  const profile = useProfile();
  const isAdmin = profile.role === "admin";
  const allowed = canRead(profile.role, "investments");
  const inv = useModuleRecords<InvestmentRecord>("investments", profile);
  const wd = useModuleRecords<WithdrawalRecord>("withdrawals", profile);
  // Admins see who each investor ID belongs to.
  const people = useLiveQuery<Person>(() => (isAdmin ? collection(db(), "users") : null), `users:${isAdmin}`);
  const [tab, setTab] = useState<Tab>("investors");
  const [investor, setInvestor] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<Editing | null>(null);

  const names = useMemo(() => new Map(people.data.filter((u) => u.investorNo).map((u) => [u.investorNo!, u.displayName || u.email])), [people.data]);
  const rows = useMemo(() => summarize(inv.data, wd.data), [inv.data, wd.data]);
  const sum = totals(rows);
  const mine = rows.find((r) => r.investorNo === profile.investorNo);

  if (!allowed) return <NoAccess />;
  if (inv.loading || wd.loading) return <Loading />;

  const who = (no: string) => investorName(no, profile, names);
  // Others' references and notes stay private to the admin.
  const seesDetail = (no: string) => isAdmin || no === profile.investorNo;
  const match = (r: InvestmentRecord) => {
    if (investor && r.investorNo !== investor) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return [who(r.investorNo), r.investorNo, r.date, String(r.amount), r.mode, seesDetail(r.investorNo) ? `${r.reference ?? ""} ${r.notes ?? ""}` : ""].join(" ").toLowerCase().includes(q);
  };
  const investments = inv.data.filter(match).sort(byDateDesc);
  const withdrawals = wd.data.filter(match).sort(byDateDesc);

  const open = (no: string, to: Tab) => {
    setInvestor(no);
    setTab(to);
  };

  return (
    <div>
      <PageHeader
        title="Investments"
        description={isAdmin ? "Money investors put in, and the profit or capital paid back to them." : "Investments in Fyntric and the profit or capital paid back. Other investors are shown by their investor ID."}
        actions={
          isAdmin && (
            <>
              <Button variant="secondary" onClick={() => setEditing({ kind: "withdrawal", record: null })}>
                <ArrowUpRight className="size-4" /> Record withdrawal
              </Button>
              <Button onClick={() => setEditing({ kind: "investment", record: null })}>
                <Plus className="size-4" /> Record investment
              </Button>
            </>
          )
        }
      />

      {profile.role === "investor" && (
        <Card className="mb-4 p-4 sm:p-5">
          {mine ? (
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <div>
                <p className="text-sm text-muted">Your investor ID</p>
                <p className="font-display text-lg font-semibold text-foreground">{mine.investorNo}</p>
              </div>
              <Figure label="You invested" value={formatCurrency(mine.invested)} />
              <Figure label="Capital in business" value={formatCurrency(mine.net)} hint={`${sharePct(mine.net, sum.net)}% of all capital`} />
              <Figure label="Profit you've withdrawn" value={formatCurrency(mine.profitOut)} />
            </div>
          ) : (
            <p className="text-sm text-muted">You don&apos;t have an investment recorded yet. Once the admin records one, your investor ID and totals appear here.</p>
          )}
        </Card>
      )}

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Total invested" value={formatCurrency(sum.invested)} hint={plural(inv.data.length, "investment")} icon={PiggyBank} />
        <StatCard label="Capital in business" value={formatCurrency(sum.net)} hint={sum.capitalOut ? `${formatCurrency(sum.capitalOut)} capital returned` : "Invested less capital returned"} icon={Landmark} accent="cyan" />
        <StatCard label="Profit withdrawn" value={formatCurrency(sum.profitOut)} hint={plural(wd.data.filter((w) => w.kind !== "capital").length, "payout")} icon={Wallet} accent="green" />
        <StatCard label="Investors" value={String(rows.length)} icon={Users} accent="violet" />
      </div>

      <Tabs
        tabs={[
          { value: "investors", label: "By investor" },
          { value: "investments", label: `Investments (${inv.data.length})` },
          { value: "withdrawals", label: `Withdrawals (${wd.data.length})` },
        ]}
        value={tab}
        onChange={setTab}
      />

      {tab === "investors" ? (
        <InvestorTable rows={rows} totalNet={sum.net} who={who} mine={profile.investorNo} onOpen={open} />
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <div className="relative min-w-0 flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle" aria-hidden />
              <input type="search" className={cn(inputClasses, "pl-9")} placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search" />
            </div>
            {investor && (
              <button type="button" onClick={() => setInvestor(null)} className="inline-flex items-center gap-1 rounded-full bg-brand-500/10 px-3 py-1.5 text-sm font-medium text-accent hover:bg-brand-500/15">
                {who(investor)} <X className="size-3.5" aria-label="Show all investors" />
              </button>
            )}
            <Button
              variant="ghost"
              size="sm"
              className="ml-auto"
              disabled={tab === "investments" ? !investments.length : !withdrawals.length}
              onClick={() => exportCsv(tab, tab === "investments" ? investments : withdrawals, who, seesDetail)}
            >
              <Download className="size-4" /> Export CSV
            </Button>
          </div>
          <EntryTable
            kind={tab === "investments" ? "investment" : "withdrawal"}
            rows={tab === "investments" ? investments : withdrawals}
            who={who}
            seesDetail={seesDetail}
            onEdit={isAdmin ? (record) => setEditing({ kind: tab === "investments" ? "investment" : "withdrawal", record }) : undefined}
          />
        </>
      )}

      {editing && (
        <EntryModal
          key={editing.record?.id ?? editing.kind}
          editing={editing}
          people={people.data}
          rows={rows}
          names={names}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function investorName(no: string, profile: UserProfile, names: Map<string, string>) {
  if (profile.role === "admin") return names.get(no) ? `${names.get(no)} (${no})` : no;
  return no === profile.investorNo ? `You (${no})` : `Investor ${no}`;
}

function Figure({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div>
      <p className="text-sm text-muted">{label}</p>
      <p className="font-display text-lg font-semibold text-foreground tabular-nums">{value}</p>
      {hint && <p className="text-xs text-subtle">{hint}</p>}
    </div>
  );
}

const th = "px-3 py-2.5 font-medium";
const td = "px-3 py-2.5";

function InvestorTable({ rows, totalNet, who, mine, onOpen }: { rows: InvestorSummary[]; totalNet: number; who: (no: string) => string; mine?: string; onOpen: (no: string, tab: Tab) => void }) {
  if (!rows.length) return <EmptyState icon={PiggyBank} title="No investments yet" description="Recorded investments and withdrawals show here, totalled by investor." />;
  return (
    <Card className="overflow-x-auto">
      <table className="w-full min-w-[760px] text-left text-sm">
        <thead className="bg-tint text-xs tracking-wide text-muted uppercase">
          <tr>
            <th className={th}>Investor</th>
            <th className={cn(th, "text-right")}>Invested</th>
            <th className={cn(th, "text-right")}>Capital returned</th>
            <th className={cn(th, "text-right")}>Capital in business</th>
            <th className={cn(th, "text-right")}>Share</th>
            <th className={cn(th, "text-right")}>Profit withdrawn</th>
            <th className={th}>Last entry</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((r) => (
            <tr key={r.investorNo} className={cn("cursor-pointer hover:bg-tint", r.investorNo === mine && "bg-brand-500/5")} onClick={() => onOpen(r.investorNo, "investments")}>
              <td className={cn(td, "font-medium whitespace-nowrap text-foreground")}>{who(r.investorNo)}</td>
              <td className={cn(td, "text-right tabular-nums")}>
                {formatCurrency(r.invested)} <span className="text-xs text-subtle">({r.investments})</span>
              </td>
              <td className={cn(td, "text-right tabular-nums")}>{r.capitalOut ? formatCurrency(r.capitalOut) : "—"}</td>
              <td className={cn(td, "text-right font-medium text-foreground tabular-nums")}>{formatCurrency(r.net)}</td>
              <td className={cn(td, "text-right tabular-nums")}>{sharePct(r.net, totalNet)}%</td>
              <td className={cn(td, "text-right tabular-nums")}>
                {r.profitOut ? (
                  <button type="button" className="text-accent hover:underline" onClick={(e) => (e.stopPropagation(), onOpen(r.investorNo, "withdrawals"))}>
                    {formatCurrency(r.profitOut)}
                  </button>
                ) : (
                  "—"
                )}
              </td>
              <td className={cn(td, "text-muted")}>{r.last ? formatDate(r.last) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function EntryTable({
  kind,
  rows,
  who,
  seesDetail,
  onEdit,
}: {
  kind: Kind;
  rows: (InvestmentRecord | WithdrawalRecord)[];
  who: (no: string) => string;
  seesDetail: (no: string) => boolean;
  onEdit?: (r: InvestmentRecord | WithdrawalRecord) => void;
}) {
  if (!rows.length)
    return <EmptyState icon={kind === "investment" ? ArrowDownLeft : ArrowUpRight} title={kind === "investment" ? "No investments found" : "No withdrawals found"} />;
  return (
    <Card className="overflow-x-auto">
      <table className="w-full min-w-[760px] text-left text-sm">
        <thead className="bg-tint text-xs tracking-wide text-muted uppercase">
          <tr>
            <th className={th}>Date</th>
            <th className={th}>Investor</th>
            {kind === "withdrawal" && <th className={th}>Type</th>}
            <th className={cn(th, "text-right")}>Amount</th>
            <th className={th}>Mode</th>
            <th className={th}>{kind === "investment" ? "Received in / by" : "Paid from / by"}</th>
            <th className={th}>Reference</th>
            <th className={th}>Notes</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((r) => {
            const detail = seesDetail(r.investorNo);
            return (
              <tr key={r.id} className={cn("align-top", onEdit && "cursor-pointer hover:bg-tint")} onClick={() => onEdit?.(r)}>
                <td className={cn(td, "whitespace-nowrap")}>{formatDate(r.date)}</td>
                <td className={cn(td, "font-medium text-foreground")}>{who(r.investorNo)}</td>
                {kind === "withdrawal" && (
                  <td className={td}>
                    {(r as WithdrawalRecord).kind === "capital" ? <Badge tone="amber">Capital</Badge> : <Badge tone="green">Profit</Badge>}
                  </td>
                )}
                <td className={cn(td, "text-right font-medium text-foreground tabular-nums")}>{formatCurrency(r.amount)}</td>
                <td className={td}>{r.mode || "—"}</td>
                <td className={td}>{detail ? r.account || r.person || "—" : "—"}</td>
                <td className={cn(td, "break-all")}>{detail ? r.reference || "—" : <span className="text-subtle">Private</span>}</td>
                <td className={cn(td, "max-w-xs text-muted")}>{detail ? r.notes || "—" : <span className="text-subtle">Private</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Card>
  );
}

function exportCsv(tab: Tab, rows: (InvestmentRecord | WithdrawalRecord)[], who: (no: string) => string, seesDetail: (no: string) => boolean) {
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const withdrawal = tab === "withdrawals";
  const head = ["Date", "Investor", ...(withdrawal ? ["Type"] : []), "Amount", "Mode", withdrawal ? "Paid from / by" : "Received in / by", "Reference", "Notes"];
  const lines = rows.map((r) => {
    const d = seesDetail(r.investorNo);
    return [
      r.date,
      who(r.investorNo),
      ...(withdrawal ? [(r as WithdrawalRecord).kind === "capital" ? "Capital" : "Profit"] : []),
      r.amount,
      r.mode,
      d ? r.account || r.person : "",
      d ? r.reference : "Private",
      d ? r.notes : "Private",
    ]
      .map(esc)
      .join(",");
  });
  const blob = new Blob([[head.map(esc).join(","), ...lines].join("\n")], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${tab}-${todayISO()}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** Record or edit an investment or a withdrawal (admins only). */
function EntryModal({ editing, people, rows, names, onClose }: { editing: Editing; people: Person[]; rows: InvestorSummary[]; names: Map<string, string>; onClose: () => void }) {
  const profile = useProfile();
  const settings = useSettings();
  const { kind, record } = editing;
  const isInvestment = kind === "investment";
  // Investments can go to any investor or admin account; withdrawals only to someone who already has an investor ID.
  const candidates = people
    .filter((u) => u.active !== false && (isInvestment ? u.role === "investor" || u.role === "admin" : !!u.investorNo))
    .sort((a, b) => (a.investorNo ?? "~").localeCompare(b.investorNo ?? "~") || (a.displayName || a.email).localeCompare(b.displayName || b.email));
  const [userId, setUserId] = useState(() => (record ? (people.find((u) => u.investorNo === record.investorNo)?.id ?? "") : ""));
  const [date, setDate] = useState(record?.date ?? todayISO());
  const [amount, setAmount] = useState(record ? String(record.amount) : "");
  const [wKind, setWKind] = useState<WithdrawalKind>((record as WithdrawalRecord | null)?.kind ?? "profit");
  const [mode, setMode] = useState(record?.mode ?? "Bank transfer");
  const [account, setAccount] = useState(record?.account ?? record?.person ?? "");
  const [reference, setReference] = useState(record?.reference ?? "");
  const [notes, setNotes] = useState(record?.notes ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const picked = people.find((u) => u.id === userId);
  const pickedNo = picked?.investorNo ?? record?.investorNo;
  const summary = rows.find((r) => r.investorNo === pickedNo);
  const cash = mode.toLowerCase() === "cash";
  const value = Number(amount);
  const before = record && !isInvestment && (record as WithdrawalRecord).kind === "capital" ? record.amount : 0;
  const overCapital = !isInvestment && wKind === "capital" && summary && value > summary.net + before;
  const what = isInvestment ? "investment" : "withdrawal";

  const save = async () => {
    setError(null);
    if (!picked && !record) return setError("Pick the investor.");
    if (!(value > 0)) return setError("Enter an amount above zero.");
    if (!date) return setError("Pick the date.");
    setBusy(true);
    try {
      let investorNo = pickedNo;
      if (!investorNo && picked) {
        // First investment: give them the next investor ID.
        investorNo = nextInvestorNo(people.map((u) => u.investorNo));
        await loggedUpdate(doc(db(), "users", picked.id), { investorNo, updatedAt: Date.now() }, `Investor ID ${investorNo}`);
      }
      const data: Record<string, unknown> = {
        investorNo,
        date,
        amount: value,
        mode,
        account: cash ? "" : account.trim(),
        person: cash ? account.trim() : "",
        reference: reference.trim(),
        notes: notes.trim(),
        ...(isInvestment ? {} : { kind: wKind }),
      };
      if (record) await updateRecord(isInvestment ? "investments" : "withdrawals", record.id, data);
      else await createRecord(isInvestment ? "investments" : "withdrawals", data, profile);
      onClose();
    } catch (e) {
      setError(friendlyError(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`${record ? "Edit" : "Record"} ${what}`}
      footer={
        <>
          {record && (
            <span className="mr-auto">
              <AdminDeleteButton
                what={`this ${what}`}
                onError={setError}
                onDelete={async () => {
                  await deleteRecord(isInvestment ? "investments" : "withdrawals", record.id);
                  onClose();
                }}
              />
            </span>
          )}
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <label className={labelClasses} htmlFor="inv-who">
            Investor
          </label>
          <select id="inv-who" className={inputClasses} value={userId} onChange={(e) => setUserId(e.target.value)}>
            <option value="">{record && !userId ? (names.get(record.investorNo) ?? record.investorNo) : "Pick…"}</option>
            {candidates.map((u) => (
              <option key={u.id} value={u.id}>
                {u.displayName || u.email}
                {u.investorNo ? ` (${u.investorNo})` : " (new investor)"}
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-subtle">
            {isInvestment
              ? "Team members with the Investor or Admin role. A new investor gets the next investor ID (FTI-001, FTI-002…) when you save. Other investors only ever see this ID, never the name."
              : "Only people who have invested are listed."}
          </p>
          {summary && (
            <p className="mt-2 rounded-lg bg-tint px-3 py-2 text-xs text-muted">
              {summary.investorNo}: invested {formatCurrency(summary.invested)}, capital in business {formatCurrency(summary.net)}, profit withdrawn {formatCurrency(summary.profitOut)}.
            </p>
          )}
        </div>

        {!isInvestment && (
          <fieldset>
            <legend className={labelClasses}>What is being withdrawn?</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {WITHDRAWAL_KINDS.map((k) => (
                <label key={k.value} className={cn("cursor-pointer rounded-lg border p-3 text-sm", wKind === k.value ? "border-brand-500 bg-brand-500/5" : "border-line")}>
                  <input type="radio" name="wkind" className="sr-only" checked={wKind === k.value} onChange={() => setWKind(k.value)} />
                  <span className="font-medium text-foreground">{k.label}</span>
                  <span className="mt-0.5 block text-xs text-muted">{k.help}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className={labelClasses} htmlFor="inv-date">
              Date
            </label>
            <input id="inv-date" type="date" className={inputClasses} value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div>
            <label className={labelClasses} htmlFor="inv-amount">
              Amount (₹)
            </label>
            <input id="inv-amount" type="number" min="0" step="0.01" inputMode="decimal" className={inputClasses} value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>
        </div>
        {overCapital && (
          <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-200">
            This is more than their capital in the business ({formatCurrency(summary!.net + before)}). Check the amount, or record the extra as profit.
          </p>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className={labelClasses} htmlFor="inv-mode">
              Mode of payment
            </label>
            <select id="inv-mode" className={inputClasses} value={mode} onChange={(e) => setMode(e.target.value)}>
              {[...new Set([...settings.lists.paymentModes, mode])].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelClasses} htmlFor="inv-account">
              {cash ? (isInvestment ? "Received by (person)" : "Paid by (person)") : isInvestment ? "Received in (bank account)" : "Paid from (bank account)"}
            </label>
            <input id="inv-account" className={inputClasses} value={account} onChange={(e) => setAccount(e.target.value)} placeholder={cash ? "Name" : "e.g. HDFC current a/c"} />
          </div>
        </div>
        <div>
          <label className={labelClasses} htmlFor="inv-ref">
            Reference
          </label>
          <input id="inv-ref" className={inputClasses} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="UTR, cheque or transaction number" />
        </div>
        <div>
          <label className={labelClasses} htmlFor="inv-notes">
            Notes
          </label>
          <textarea id="inv-notes" rows={3} className={inputClasses} value={notes} onChange={(e) => setNotes(e.target.value)} />
          <p className="mt-1 text-xs text-subtle">The reference and notes are seen by admins and this investor only.</p>
        </div>
        {error && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">{error}</p>}
      </div>
    </Modal>
  );
}
