import type { BaseRecord } from "@/types";

/** Investor IDs look like FTI-001. Records name an investor by this ID only, never by name. */
export const INVESTOR_PREFIX = "FTI-";

export type WithdrawalKind = "profit" | "capital";

export const WITHDRAWAL_KINDS: { value: WithdrawalKind; label: string; help: string }[] = [
  { value: "profit", label: "Profit", help: "A share of the profit paid out. Their invested capital stays the same." },
  { value: "capital", label: "Capital", help: "Part of the money they invested is returned. Their capital in the business goes down." },
];

export type InvestmentRecord = BaseRecord & {
  investorNo: string;
  date: string;
  amount: number;
  mode?: string;
  account?: string;
  person?: string;
  reference?: string;
  notes?: string;
};

export type WithdrawalRecord = InvestmentRecord & { kind: WithdrawalKind };

export interface InvestorSummary {
  investorNo: string;
  invested: number;
  investments: number;
  capitalOut: number;
  profitOut: number;
  /** Capital still in the business: invested less capital returned. */
  net: number;
  last: string;
}

/** The next free investor ID after those already given out. */
export function nextInvestorNo(taken: (string | undefined | null)[]): string {
  const max = taken.reduce((m, no) => {
    const n = no?.startsWith(INVESTOR_PREFIX) ? Number(no.slice(INVESTOR_PREFIX.length)) : NaN;
    return Number.isFinite(n) && n > m ? n : m;
  }, 0);
  return `${INVESTOR_PREFIX}${String(max + 1).padStart(3, "0")}`;
}

const amt = (v: unknown) => Number(v) || 0;

/** One row per investor, biggest capital first. */
export function summarize(investments: InvestmentRecord[], withdrawals: WithdrawalRecord[]): InvestorSummary[] {
  const map = new Map<string, InvestorSummary>();
  const get = (no: string) => {
    let s = map.get(no);
    if (!s) {
      s = { investorNo: no, invested: 0, investments: 0, capitalOut: 0, profitOut: 0, net: 0, last: "" };
      map.set(no, s);
    }
    return s;
  };
  for (const r of investments) {
    const s = get(r.investorNo);
    s.invested += amt(r.amount);
    s.investments += 1;
    if (r.date > s.last) s.last = r.date;
  }
  for (const r of withdrawals) {
    const s = get(r.investorNo);
    if (r.kind === "capital") s.capitalOut += amt(r.amount);
    else s.profitOut += amt(r.amount);
    if (r.date > s.last) s.last = r.date;
  }
  for (const s of map.values()) s.net = s.invested - s.capitalOut;
  return [...map.values()].sort((a, b) => b.net - a.net || a.investorNo.localeCompare(b.investorNo));
}

export function totals(rows: InvestorSummary[]) {
  return rows.reduce(
    (t, s) => ({ invested: t.invested + s.invested, capitalOut: t.capitalOut + s.capitalOut, profitOut: t.profitOut + s.profitOut, net: t.net + s.net }),
    { invested: 0, capitalOut: 0, profitOut: 0, net: 0 },
  );
}

/** Share of the capital now in the business, as a percentage (0 when nothing is invested). */
export function sharePct(net: number, totalNet: number): number {
  return totalNet > 0 ? Math.round((net / totalNet) * 1000) / 10 : 0;
}

export const byDateDesc = <T extends { date: string; createdAt?: number }>(a: T, b: T) =>
  b.date.localeCompare(a.date) || (b.createdAt ?? 0) - (a.createdAt ?? 0);
