import { randomInt } from "node:crypto";
import { diff, labelOf, type LogAction } from "@/lib/audit";
import { firebaseProjectId, emulatorMode } from "./config";

/**
 * Firestore over its REST API, signed in as the person using Claude (their Firebase ID token). The ERP's
 * firestore.rules apply exactly as they do in the browser, so Claude can only do what that person's role allows.
 * The same pattern is already used by /api/payslip-email.
 */

type Value =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { stringValue: string }
  | { timestampValue: string }
  | { arrayValue: { values?: Value[] } }
  | { mapValue: { fields?: Record<string, Value> } }
  | { referenceValue: string }
  | { geoPointValue: { latitude: number; longitude: number } }
  | { bytesValue: string };

export type Data = Record<string, unknown>;

export function toValue(v: unknown): Value {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === "boolean") return { booleanValue: v };
  if (typeof v === "number") return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === "string") return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toValue) } };
  if (typeof v === "object") return { mapValue: { fields: toFields(v as Data) } };
  return { stringValue: String(v) };
}

export function toFields(data: Data): Record<string, Value> {
  return Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined).map(([k, v]) => [k, toValue(v)]));
}

export function fromValue(v: Value): unknown {
  if ("nullValue" in v) return null;
  if ("booleanValue" in v) return v.booleanValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("stringValue" in v) return v.stringValue;
  if ("timestampValue" in v) return Date.parse(v.timestampValue);
  if ("arrayValue" in v) return (v.arrayValue.values ?? []).map(fromValue);
  if ("mapValue" in v) return fromFields(v.mapValue.fields ?? {});
  if ("referenceValue" in v) return v.referenceValue;
  if ("geoPointValue" in v) return v.geoPointValue;
  if ("bytesValue" in v) return v.bytesValue;
  return null;
}

export function fromFields(fields: Record<string, Value>): Data {
  return Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, fromValue(v)]));
}

/** A new document id like Firestore's own (20 letters and digits). */
export function newId(): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let id = "";
  for (let i = 0; i < 20; i++) id += chars[randomInt(chars.length)];
  return id;
}

/** Firestore refused the request; `message` is safe to show to the person. */
export class FirestoreError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

interface RawDoc {
  name: string;
  fields?: Record<string, Value>;
}

type Op = "==" | "!=" | "<" | "<=" | ">" | ">=" | "array-contains" | "in";
const OPS: Record<Op, string> = {
  "==": "EQUAL",
  "!=": "NOT_EQUAL",
  "<": "LESS_THAN",
  "<=": "LESS_THAN_OR_EQUAL",
  ">": "GREATER_THAN",
  ">=": "GREATER_THAN_OR_EQUAL",
  "array-contains": "ARRAY_CONTAINS",
  in: "IN",
};

type Write = Record<string, unknown>;

/** Who is acting, for record stamps and the activity log. */
export interface Actor {
  uid: string;
  email: string;
  displayName: string;
  role: string;
  extraRoles: string[];
  employeeId: string | null;
  active: boolean;
  /** An admin turned on the in-app voice assistant for this person (users/{uid}.voiceAssistant). */
  voiceAssistant?: boolean;
}

export class FirestoreRest {
  private readonly root: string;
  private readonly base: string;

  constructor(private readonly idToken: string) {
    const host = emulatorMode() ? "http://127.0.0.1:8080" : "https://firestore.googleapis.com";
    this.root = `projects/${firebaseProjectId()}/databases/(default)/documents`;
    this.base = `${host}/v1/${this.root}`;
  }

  /** Full resource name of a document path such as "leads/abc". */
  name(path: string) {
    return `${this.root}/${path}`;
  }

  private async call<T>(url: string, init?: RequestInit): Promise<T> {
    const res = await fetch(url, {
      ...init,
      headers: { Authorization: `Bearer ${this.idToken}`, "Content-Type": "application/json", ...(init?.headers ?? {}) },
      cache: "no-store",
    });
    if (res.ok) return (await res.json()) as T;
    const body = (await res.json().catch(() => null)) as { error?: { status?: string; message?: string } } | null;
    const status = body?.error?.status;
    if (res.status === 403 || status === "PERMISSION_DENIED") throw new FirestoreError("The ERP's permissions don't let your role do this.", 403);
    if (res.status === 404 || status === "NOT_FOUND") throw new FirestoreError("That record doesn't exist (or was deleted).", 404);
    if (status === "ALREADY_EXISTS") throw new FirestoreError("A record with that id already exists.", 409);
    throw new FirestoreError(`The database refused the request (${status ?? res.status}).`, res.status);
  }

  /** One document, or null if it doesn't exist. */
  async get(path: string): Promise<(Data & { id: string }) | null> {
    try {
      const doc = await this.call<RawDoc>(`${this.base}/${path}`);
      return { ...fromFields(doc.fields ?? {}), id: doc.name.split("/").pop() ?? "" };
    } catch (e) {
      if (e instanceof FirestoreError && e.status === 404) return null;
      throw e;
    }
  }

  /**
   * Documents of a collection (optionally under a parent document), with simple equality-style filters.
   * Keep queries to one filter field and no ordering, so they never need a composite index; sort in memory.
   */
  async list(collection: string, opts: { parent?: string; where?: [string, Op, unknown][]; limit?: number } = {}): Promise<(Data & { id: string })[]> {
    const filters = (opts.where ?? []).map(([field, op, value]) => ({ fieldFilter: { field: { fieldPath: field }, op: OPS[op], value: toValue(value) } }));
    const structuredQuery: Record<string, unknown> = { from: [{ collectionId: collection }], limit: opts.limit ?? 500 };
    if (filters.length === 1) structuredQuery.where = filters[0];
    if (filters.length > 1) structuredQuery.where = { compositeFilter: { op: "AND", filters } };
    const url = opts.parent ? `${this.base}/${opts.parent}:runQuery` : `${this.base}:runQuery`;
    const rows = await this.call<{ document?: RawDoc }[]>(url, { method: "POST", body: JSON.stringify({ structuredQuery }) });
    return rows.filter((r) => r.document).map((r) => ({ ...fromFields(r.document!.fields ?? {}), id: r.document!.name.split("/").pop() ?? "" }));
  }

  /** Several writes in one go: all of them happen, or none. */
  async commit(writes: Write[]): Promise<void> {
    await this.call(`${this.base}:commit`, { method: "POST", body: JSON.stringify({ writes }) });
  }

  // ---------- Write builders ----------

  create(path: string, data: Data): Write {
    return { update: { name: this.name(path), fields: toFields(data) }, currentDocument: { exists: false } };
  }

  /** Changes only the given fields of an existing document. */
  patch(path: string, data: Data): Write {
    const fields = toFields(data);
    return { update: { name: this.name(path), fields }, updateMask: { fieldPaths: Object.keys(fields) }, currentDocument: { exists: true } };
  }

  /**
   * An activity log entry, written like the browser's (src/lib/audit.ts) so it shows on Admin > Activity log.
   * The rules require `at` to be the server's time, which the REQUEST_TIME transform sets.
   */
  log(actor: Actor, e: { action: LogAction; module: string; recordId: string; before: Data | null; after: Data | null }): Write {
    const entry = {
      action: e.action,
      module: e.module,
      recordId: e.recordId,
      recordLabel: labelOf(e.after ?? e.before),
      changes: diff(e.before, e.after),
      note: "Done through Claude",
      userId: actor.uid,
      userName: actor.displayName,
      userEmail: actor.email,
      role: actor.role,
      ip: null,
      location: null,
      device: "Claude (connector)",
      path: "/api/mcp",
    };
    return {
      update: { name: this.name(`logs/${newId()}`), fields: toFields(entry) },
      updateTransforms: [{ fieldPath: "at", setToServerValue: "REQUEST_TIME" }],
      currentDocument: { exists: false },
    };
  }
}

/**
 * The fields every new record gets, as createRecord() in src/lib/records.ts sets them. Records the app makes
 * without createRecord (proposals, project files and notes) leave out employeeId: pass { employeeId: false }.
 */
export function stamp(actor: Actor, opts: { employeeId?: boolean } = {}): Data {
  const now = Date.now();
  return {
    userId: actor.uid,
    userName: actor.displayName,
    ...(opts.employeeId === false ? {} : { employeeId: actor.employeeId }),
    createdBy: actor.uid,
    createdAt: now,
    updatedAt: now,
  };
}
