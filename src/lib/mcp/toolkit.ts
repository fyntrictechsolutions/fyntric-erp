import { hasRole, type Role, type UserRole } from "@/config/roles";
import { leadsModule } from "@/config/modules/crm";
import { projectsModule } from "@/config/modules/projects";
import { FOLLOWUP_STATUS } from "@/config/modules/sales";
import { DEFAULT_BUSINESS } from "@/config/settingsDefaults";
import { storageBucket, TIME_ZONE, emulatorMode } from "./config";
import { FirestoreRest, newId, stamp, type Actor, type Data } from "./firestore";

/** Shared pieces for the connector's tools (tools.ts and the tools-*.ts files). */

export interface ToolContext {
  fs: FirestoreRest;
  actor: Actor;
  /** Lets the tool use a fresh ID token for Storage uploads. */
  idToken: string;
  origin: string;
}

export type JsonSchema = Record<string, unknown>;

export interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: JsonSchema;
  annotations: { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean };
  run: (args: Record<string, unknown>, ctx: ToolContext) => Promise<unknown>;
}

// ---------- Helpers ----------

export const optionsOf = (fields: { name: string; options?: { value: string }[] }[], name: string) =>
  (fields.find((f) => f.name === name)?.options ?? []).map((o) => o.value);

export const LEAD_STAGES = optionsOf(leadsModule.fields, "stage");
export const PROJECT_STATUSES = optionsOf(projectsModule.fields, "status");
export const PROJECT_PRIORITIES = optionsOf(projectsModule.fields, "priority");
export const FOLLOWUP_STATUSES = FOLLOWUP_STATUS.map((o) => o.value);

export const DATE = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$", description: "YYYY-MM-DD" };
export const TIME = { type: "string", pattern: "^\\d{2}:\\d{2}$", description: "HH:MM, 24-hour, India time" };

/** Today and the current time where the team works (the server runs in UTC). */
export function local(): { date: string; time: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date())
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

export const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
export const has = (args: Record<string, unknown>, key: string) => args[key] !== undefined && args[key] !== null;

export function need(args: Record<string, unknown>, key: string): string {
  const v = str(args[key]);
  if (!v) throw new Error(`"${key}" is required.`);
  return v;
}

export function oneOf(value: unknown, allowed: string[], field: string): string {
  const v = str(value);
  if (!allowed.includes(v)) throw new Error(`"${field}" must be one of: ${allowed.join(", ")}.`);
  return v;
}

/** Only the given keys, without undefined. */
export function pick(args: Record<string, unknown>, keys: string[]): Data {
  return Object.fromEntries(keys.filter((k) => has(args, k)).map((k) => [k, typeof args[k] === "string" ? (args[k] as string).trim() : args[k]]));
}

export function matches(record: Data, fields: string[], q: string): boolean {
  if (!q) return true;
  const needle = q.toLowerCase();
  return fields.some((f) => {
    const v = record[f];
    return (Array.isArray(v) ? v.join(" ") : String(v ?? "")).toLowerCase().includes(needle);
  });
}

export const newest = (a: Data, b: Data) => Number(b.updatedAt ?? b.createdAt ?? 0) - Number(a.updatedAt ?? a.createdAt ?? 0);
export const when = (ms: unknown) => (typeof ms === "number" && ms > 0 ? new Date(ms).toISOString() : null);

export async function mustGet(fs: FirestoreRest, path: string, what: string) {
  const doc = await fs.get(path);
  if (!doc) throw new Error(`No ${what} with id ${path.split("/").pop()}.`);
  return doc;
}

export const leadSummary = (l: Data & { id: string }, origin: string) => ({
  id: l.id,
  name: l.name,
  company: l.company ?? null,
  phone: l.phone ?? null,
  email: l.email ?? null,
  stage: l.stage,
  estimatedValue: l.estimatedValue ?? null,
  service: l.service ?? null,
  updatedAt: when(l.updatedAt),
  link: `${origin}/crm/leads/view?id=${l.id}`,
});

export const projectSummary = (p: Data & { id: string }, origin: string) => ({
  id: p.id,
  name: p.name,
  code: p.code ?? null,
  client: p.clientIdLabel ?? null,
  manager: p.managerIdLabel ?? null,
  status: p.status,
  priority: p.priority ?? null,
  dueDate: p.dueDate ?? null,
  progress: p.progress ?? null,
  link: `${origin}/projects/view?id=${p.id}`,
});

/** Writes a new record (at `path`, a collection or sub-collection) plus its activity log entry, all or nothing. */
export async function createLogged(ctx: ToolContext, path: string, data: Data, opts: { employeeId?: boolean } = {}) {
  const id = newId();
  const record = { ...data, ...stamp(ctx.actor, opts) };
  await ctx.fs.commit([
    ctx.fs.create(`${path}/${id}`, record),
    ctx.fs.log(ctx.actor, { action: "create", module: path.split("/").pop()!, recordId: id, before: null, after: record }),
  ]);
  return { id, record };
}

/** Changes some fields of a record plus its activity log entry. Ownership fields are never touched. */
export async function updateLogged(ctx: ToolContext, collection: string, id: string, before: Data, patch: Data) {
  for (const k of ["id", "userId", "userName", "employeeId", "createdBy", "createdAt"]) delete patch[k];
  const change = { ...patch, updatedAt: Date.now() };
  await ctx.fs.commit([
    ctx.fs.patch(`${collection}/${id}`, change),
    ctx.fs.log(ctx.actor, { action: "update", module: collection.split("/").pop()!, recordId: id, before, after: { ...before, ...change } }),
  ]);
  return { ...before, ...change };
}

export async function companyName(fs: FirestoreRest): Promise<string> {
  const business = await fs.get("settings/business").catch(() => null);
  return str(business?.name) || DEFAULT_BUSINESS.name;
}


/** True when the person acts in any of these roles (main role or "Also acts as"). The rules decide anyway; this picks what to read. */
export const actsAs = (actor: Actor, ...roles: Role[]) => hasRole({ role: actor.role as UserRole, extraRoles: actor.extraRoles as UserRole[] }, ...roles);

/** Settings with the app's defaults filled in (settings/business, settings/lists, settings/app). */
export async function settingsOf<T extends object>(fs: FirestoreRest, section: "business" | "lists" | "app", defaults: T): Promise<T> {
  const saved = await fs.get(`settings/${section}`).catch(() => null);
  return { ...defaults, ...(saved ?? {}) } as T;
}

/** A file Claude sent as base64, checked for size. */
export function decodeFile(args: Record<string, unknown>, maxBytes: number, what = "file"): { bytes: Buffer; fileName: string; original: string; mime: string } {
  const bytes = Buffer.from(need(args, "contentBase64"), "base64");
  if (!bytes.length) throw new Error(`The ${what} is empty.`);
  if (bytes.length > maxBytes) throw new Error(`The ${what} is over ${(maxBytes / 1024 / 1024).toFixed(1).replace(/\.0$/, "")} MB, too large to send through Claude. Upload it in the app instead.`);
  const original = need(args, "fileName");
  return { bytes, original, fileName: original.replace(/[^\w.\- ()]+/g, "_").slice(-120) || "file", mime: str(args.mimeType) || "application/octet-stream" };
}

/** Uploads to Firebase Storage as the person (storage.rules apply). Returns the download token Storage made. */
export async function uploadToStorage(ctx: ToolContext, path: string, bytes: Buffer, mime: string): Promise<string | null> {
  const host = emulatorMode() ? "http://127.0.0.1:9199" : "https://firebasestorage.googleapis.com";
  const res = await fetch(`${host}/v0/b/${storageBucket()}/o?name=${encodeURIComponent(path)}`, {
    method: "POST",
    headers: { Authorization: `Firebase ${ctx.idToken}`, "Content-Type": mime },
    body: new Uint8Array(bytes),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(res.status === 403 ? "Storage refused the file: your role may not add files here, or the file type isn't allowed." : `Storage refused the file (${res.status}).`);
  const meta = (await res.json().catch(() => ({}))) as { downloadTokens?: string };
  return meta.downloadTokens?.split(",")[0] ?? null;
}

/** The public download address of a Storage file with its token (as getDownloadURL gives it). */
export function downloadUrl(path: string, token: string | null): string {
  const host = emulatorMode() ? "http://127.0.0.1:9199" : "https://firebasestorage.googleapis.com";
  return `${host}/v0/b/${storageBucket()}/o/${encodeURIComponent(path)}?alt=media${token ? `&token=${token}` : ""}`;
}

/** Runs a read and returns null instead of failing when the person's role can't see it (for summaries). */
export async function ifAllowed<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch {
    return null;
  }
}

export const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * The projects this person may list: everything for most internal roles, only their team's projects for
 * Other Staff (the rules refuse a wider query), and their company's projects for clients.
 */
export async function readableProjects(ctx: ToolContext, where: [string, "==", unknown][] = []) {
  const { actor, fs } = ctx;
  if (actsAs(actor, "admin", "project_manager", "hr_manager", "sales", "investor", "viewer")) return fs.list("projects", { where });
  if (actsAs(actor, "staff") && actor.employeeId) {
    const mine = await fs.list("projects", { where: [["teamIds", "array-contains", actor.employeeId]] });
    return mine.filter((p) => where.every(([k, , v]) => p[k] === v));
  }
  return [];
}
