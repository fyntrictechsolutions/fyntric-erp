// Currencies a quote, proposal, invoice or payment can be in. Amounts are stored in that currency;
// reports turn them into rupees with the record's exchange rate (fxRate = ₹ for 1 unit).
// No imports, so tests can load it directly with Node.

export interface CurrencyInfo {
  code: string;
  label: string;
  /** Formatting locale: Indian grouping (1,00,000) for rupees, international (100,000) for the rest. */
  locale: string;
  /** Digits after the point: 3 for the Gulf dinars and rial (1000 fils / baisa). */
  decimals: number;
  /** Words on documents, e.g. "US Dollars ... and ... Cents Only". */
  major: string;
  minor: string;
}

export const BASE_CURRENCY = "INR";

export const CURRENCIES: CurrencyInfo[] = [
  { code: "INR", label: "Indian rupee (₹)", locale: "en-IN", decimals: 2, major: "Rupees", minor: "Paise" },
  { code: "USD", label: "US dollar ($)", locale: "en-US", decimals: 2, major: "US Dollars", minor: "Cents" },
  { code: "AED", label: "UAE dirham (AED)", locale: "en-US", decimals: 2, major: "UAE Dirhams", minor: "Fils" },
  { code: "SAR", label: "Saudi riyal (SAR)", locale: "en-US", decimals: 2, major: "Saudi Riyals", minor: "Halalas" },
  { code: "QAR", label: "Qatari riyal (QAR)", locale: "en-US", decimals: 2, major: "Qatari Riyals", minor: "Dirhams" },
  { code: "KWD", label: "Kuwaiti dinar (KWD)", locale: "en-US", decimals: 3, major: "Kuwaiti Dinars", minor: "Fils" },
  { code: "OMR", label: "Omani rial (OMR)", locale: "en-US", decimals: 3, major: "Omani Rials", minor: "Baisa" },
  { code: "BHD", label: "Bahraini dinar (BHD)", locale: "en-US", decimals: 3, major: "Bahraini Dinars", minor: "Fils" },
  { code: "EUR", label: "Euro (€)", locale: "en-IE", decimals: 2, major: "Euros", minor: "Cents" },
  { code: "GBP", label: "British pound (£)", locale: "en-GB", decimals: 2, major: "Pounds Sterling", minor: "Pence" },
];

export const CURRENCY_OPTIONS = CURRENCIES.map((c) => ({ value: c.code, label: c.label }));

/** The record's currency code, INR when it has none (everything saved before currencies existed). */
export function currencyOf(record: object | null | undefined): string {
  const v = record ? (record as { currency?: unknown }).currency : undefined;
  const code = typeof v === "string" ? v : "";
  return CURRENCIES.some((c) => c.code === code) ? code : BASE_CURRENCY;
}

export function currencyInfo(code: unknown): CurrencyInfo {
  return CURRENCIES.find((c) => c.code === code) ?? CURRENCIES[0];
}

export const isForeign = (code: unknown) => currencyInfo(code).code !== BASE_CURRENCY;

const formatters = new Map<string, Intl.NumberFormat>();

/**
 * e.g. ₹1,50,000 · $2,500 · $2,500.50 · KWD 1,250.125 · €900. Rupees stay whole (as before); other currencies
 * show all their cents / fils when there are any.
 */
export function formatMoney(value: unknown, currency: unknown = BASE_CURRENCY, compact = false): string {
  const n = Number(value);
  if (value === undefined || value === null || value === "" || Number.isNaN(n)) return "—";
  const c = currencyInfo(currency);
  // Whole amounts stay short ($2,500); others show every digit of the currency ($2,500.50, KWD 20.500).
  const style = compact ? "compact" : c.code === BASE_CURRENCY || Number.isInteger(n) ? "whole" : "exact";
  const key = `${c.code}:${style}`;
  let f = formatters.get(key);
  if (!f) {
    f = new Intl.NumberFormat(c.locale, {
      style: "currency",
      currency: c.code,
      ...(style === "compact"
        ? { notation: "compact", maximumFractionDigits: 1 }
        : style === "whole"
          ? { maximumFractionDigits: 0 }
          : { minimumFractionDigits: c.decimals, maximumFractionDigits: c.decimals }),
    });
    formatters.set(key, f);
  }
  return f.format(n);
}

/** The short sign shown next to inputs and column headings, e.g. ₹, $, KWD. */
export function currencySymbol(currency: unknown): string {
  const c = currencyInfo(currency);
  const part = new Intl.NumberFormat(c.locale, { style: "currency", currency: c.code }).formatToParts(0).find((p) => p.type === "currency");
  return part?.value ?? c.code;
}

/** An amount in rupees: foreign amounts times the record's exchange rate (0 when the rate is missing). */
export function toBase(value: unknown, record: object | null | undefined): number {
  const n = Number(value) || 0;
  if (!isForeign(currencyOf(record))) return n;
  const rate = Number((record as { fxRate?: unknown } | null | undefined)?.fxRate) || 0;
  return Math.round(n * rate * 100) / 100;
}

/** Money fields that reports add up. */
export const MONEY_FIELDS = ["amount", "total", "subtotal", "taxTotal", "discount", "balance", "amountPaid"] as const;

/** A copy of the record with its money fields in rupees, for reports and the dashboard. */
export function inBase<T extends object>(record: T): T {
  if (!isForeign(currencyOf(record))) return record;
  const out = { ...record } as Record<string, unknown>;
  for (const f of MONEY_FIELDS) if (out[f] !== undefined && out[f] !== null && out[f] !== "") out[f] = toBase(out[f], record);
  return out as T;
}
