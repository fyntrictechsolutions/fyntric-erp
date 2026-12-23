import { currencyInfo } from "@/lib/currency";

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function belowHundred(n: number) {
  return n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ""}`;
}

function belowThousand(n: number) {
  const h = Math.floor(n / 100);
  const rest = n % 100;
  return [h ? `${ONES[h]} Hundred` : "", rest ? belowHundred(rest) : ""].filter(Boolean).join(" ");
}

/** Whole number in the Indian system: crore, lakh, thousand. */
function integerWords(n: number): string {
  if (n === 0) return "Zero";
  const parts: string[] = [];
  const crore = Math.floor(n / 10000000);
  if (crore) parts.push(`${integerWords(crore)} Crore`);
  n %= 10000000;
  const lakh = Math.floor(n / 100000);
  if (lakh) parts.push(`${belowHundred(lakh)} Lakh`);
  n %= 100000;
  const thousand = Math.floor(n / 1000);
  if (thousand) parts.push(`${belowHundred(thousand)} Thousand`);
  n %= 1000;
  if (n) parts.push(belowThousand(n));
  return parts.join(" ");
}

/** Whole number in the international system: billion, million, thousand. */
function internationalWords(n: number): string {
  if (n === 0) return "Zero";
  const parts: string[] = [];
  for (const [size, name] of [[1e9, "Billion"], [1e6, "Million"], [1e3, "Thousand"]] as const) {
    const q = Math.floor(n / size);
    if (q) parts.push(`${internationalWords(q)} ${name}`);
    n %= size;
  }
  if (n) parts.push(belowThousand(n));
  return parts.join(" ");
}

/**
 * e.g. 7500.5 → "Rupees Seven Thousand Five Hundred and Fifty Paise Only";
 * with "KWD", 1250.5 → "Kuwaiti Dinars One Thousand Two Hundred Fifty and Five Hundred Fils Only".
 */
export function amountInWords(value: unknown, currency: unknown = "INR") {
  const c = currencyInfo(currency);
  const scale = 10 ** c.decimals;
  const amount = Math.round((Number(value) || 0) * scale) / scale;
  const whole = Math.floor(amount);
  const minor = Math.round((amount - whole) * scale);
  const words = c.code === "INR" ? integerWords(whole) : internationalWords(whole);
  return `${c.major} ${words}${minor ? ` and ${belowThousand(minor)} ${c.minor}` : ""} Only`;
}
