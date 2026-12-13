// Matching a hired candidate to an employee record that already exists.
// No imports, so the rules tests can load it directly with Node.

export interface EmployeeLike {
  id: string;
  fullName?: unknown;
  employeeCode?: unknown;
  email?: unknown;
  accountEmail?: unknown;
  status?: unknown;
  [key: string]: unknown;
}

/** Employee fields a link may fill from the offer letter, but only when they are empty. */
export const LINK_FILL_FIELDS = ["designation", "department", "joiningDate", "phone", "dateOfBirth", "address"] as const;

export function normEmail(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

/** The email as it should be looked up in Firestore: lower case, plus the spelling stored on the candidate. */
export function emailVariants(email: unknown): string[] {
  const stored = typeof email === "string" ? email.trim() : "";
  return [...new Set([normEmail(email), stored].filter(Boolean))];
}

/** Active (not exited) employees whose email or sign-in email is the given email, ignoring case and spaces. */
export function matchEmployeesByEmail<T extends EmployeeLike>(employees: T[], email: unknown): T[] {
  const want = normEmail(email);
  if (!want) return [];
  const seen = new Set<string>();
  return employees.filter((e) => {
    if (seen.has(e.id) || e.status === "exited") return false;
    const hit = normEmail(e.email) === want || normEmail(e.accountEmail) === want;
    if (hit) seen.add(e.id);
    return hit;
  });
}

export type LinkDecision<T> = { kind: "none" } | { kind: "one"; employee: T } | { kind: "many"; employees: T[] };

export function decideLink<T>(matches: T[]): LinkDecision<T> {
  if (matches.length === 0) return { kind: "none" };
  if (matches.length === 1) return { kind: "one", employee: matches[0] };
  return { kind: "many", employees: matches };
}

export function employeeLabel(e: EmployeeLike): string {
  const name = typeof e.fullName === "string" && e.fullName.trim() ? e.fullName.trim() : "Unnamed";
  const code = typeof e.employeeCode === "string" && e.employeeCode.trim() ? e.employeeCode.trim() : "no code";
  return `${name} (${code})`;
}

const isEmpty = (v: unknown) => v === undefined || v === null || (typeof v === "string" && v.trim() === "");

/**
 * The fields to write on an existing employee when a candidate is linked to it: only the ones that are
 * empty now, from the offer letter details, plus candidateId when that is empty too. Never touches anything else.
 */
export function employeeFillPatch(employee: EmployeeLike, details: Record<string, unknown>, candidateId: string): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  for (const f of LINK_FILL_FIELDS) {
    if (isEmpty(employee[f]) && !isEmpty(details[f])) patch[f] = details[f];
  }
  if (isEmpty(employee.candidateId)) patch.candidateId = candidateId;
  return patch;
}
