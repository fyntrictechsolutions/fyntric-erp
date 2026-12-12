import { leadsModule } from "@/config/modules/crm";
import { docNumber } from "@/config/modules/options";
import { projectsModule } from "@/config/modules/projects";
import { FOLLOWUP_STATUS } from "@/config/modules/sales";
import { DEFAULT_BUSINESS, DEFAULT_LISTS } from "@/config/settingsDefaults";
import { aiPrompt, parseProposalJson } from "@/lib/proposalJson";
import { KINDS, type Party } from "@/lib/salesDocs";
import { storageBucket, TIME_ZONE, useEmulators } from "./config";
import { FirestoreRest, newId, stamp, type Actor, type Data } from "./firestore";

/**
 * What Claude can do in the ERP. Each tool mirrors what the app's own screens write (same fields, same
 * follow-up on a new lead, same activity log entry), and runs as the signed-in person, so firestore.rules decide.
 *
 * Deliberately left out of this first set: deleting anything, converting a lead to a client, invoices,
 * payments, payroll and HR. Add tools here one at a time.
 */

export interface ToolContext {
  fs: FirestoreRest;
  actor: Actor;
  /** Lets the tool use a fresh ID token for Storage uploads. */
  idToken: string;
  origin: string;
}

type JsonSchema = Record<string, unknown>;

export interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: JsonSchema;
  annotations: { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean };
  run: (args: Record<string, unknown>, ctx: ToolContext) => Promise<unknown>;
}

// ---------- Helpers ----------

const optionsOf = (fields: { name: string; options?: { value: string }[] }[], name: string) =>
  (fields.find((f) => f.name === name)?.options ?? []).map((o) => o.value);

const LEAD_STAGES = optionsOf(leadsModule.fields, "stage");
const PROJECT_STATUSES = optionsOf(projectsModule.fields, "status");
const PROJECT_PRIORITIES = optionsOf(projectsModule.fields, "priority");
const FOLLOWUP_STATUSES = FOLLOWUP_STATUS.map((o) => o.value);

const DATE = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$", description: "YYYY-MM-DD" };
const TIME = { type: "string", pattern: "^\\d{2}:\\d{2}$", description: "HH:MM, 24-hour, India time" };

/** Today and the current time where the team works (the server runs in UTC). */
function local(): { date: string; time: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date())
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const has = (args: Record<string, unknown>, key: string) => args[key] !== undefined && args[key] !== null;

function need(args: Record<string, unknown>, key: string): string {
  const v = str(args[key]);
  if (!v) throw new Error(`"${key}" is required.`);
  return v;
}

function oneOf(value: unknown, allowed: string[], field: string): string {
  const v = str(value);
  if (!allowed.includes(v)) throw new Error(`"${field}" must be one of: ${allowed.join(", ")}.`);
  return v;
}

/** Only the given keys, without undefined. */
function pick(args: Record<string, unknown>, keys: string[]): Data {
  return Object.fromEntries(keys.filter((k) => has(args, k)).map((k) => [k, typeof args[k] === "string" ? (args[k] as string).trim() : args[k]]));
}

function matches(record: Data, fields: string[], q: string): boolean {
  if (!q) return true;
  const needle = q.toLowerCase();
  return fields.some((f) => {
    const v = record[f];
    return (Array.isArray(v) ? v.join(" ") : String(v ?? "")).toLowerCase().includes(needle);
  });
}

const newest = (a: Data, b: Data) => Number(b.updatedAt ?? b.createdAt ?? 0) - Number(a.updatedAt ?? a.createdAt ?? 0);
const when = (ms: unknown) => (typeof ms === "number" && ms > 0 ? new Date(ms).toISOString() : null);

async function mustGet(fs: FirestoreRest, path: string, what: string) {
  const doc = await fs.get(path);
  if (!doc) throw new Error(`No ${what} with id ${path.split("/").pop()}.`);
  return doc;
}

const leadSummary = (l: Data & { id: string }, origin: string) => ({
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

const projectSummary = (p: Data & { id: string }, origin: string) => ({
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
async function createLogged(ctx: ToolContext, path: string, data: Data, opts: { employeeId?: boolean } = {}) {
  const id = newId();
  const record = { ...data, ...stamp(ctx.actor, opts) };
  await ctx.fs.commit([
    ctx.fs.create(`${path}/${id}`, record),
    ctx.fs.log(ctx.actor, { action: "create", module: path.split("/").pop()!, recordId: id, before: null, after: record }),
  ]);
  return { id, record };
}

/** Changes some fields of a record plus its activity log entry. Ownership fields are never touched. */
async function updateLogged(ctx: ToolContext, collection: string, id: string, before: Data, patch: Data) {
  for (const k of ["id", "userId", "userName", "employeeId", "createdBy", "createdAt"]) delete patch[k];
  const change = { ...patch, updatedAt: Date.now() };
  await ctx.fs.commit([
    ctx.fs.patch(`${collection}/${id}`, change),
    ctx.fs.log(ctx.actor, { action: "update", module: collection, recordId: id, before, after: { ...before, ...change } }),
  ]);
  return { ...before, ...change };
}

async function companyName(fs: FirestoreRest): Promise<string> {
  const business = await fs.get("settings/business").catch(() => null);
  return str(business?.name) || DEFAULT_BUSINESS.name;
}

// ---------- Tools ----------

const leadFields = {
  name: { type: "string", description: "Contact person's name" },
  company: { type: "string" },
  email: { type: "string" },
  phone: { type: "string", description: "Phone or WhatsApp number" },
  address: { type: "string" },
  source: { type: "string", description: `Where the lead came from. Usual values: ${DEFAULT_LISTS.leadSources.join(", ")}` },
  service: { type: "array", items: { type: "string" }, description: `Services they're interested in. Usual values: ${DEFAULT_LISTS.services.join(", ")}` },
  estimatedValue: { type: "number", description: "Estimated deal value in INR" },
  notes: { type: "string" },
};

export const TOOLS: Tool[] = [
  {
    name: "whoami",
    title: "Who am I in the ERP",
    description: "Shows which Fyntric ERP account Claude is acting as, and its role. Use it when unsure what the person is allowed to do.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
    run: async (_args, { actor }) => ({ name: actor.displayName, email: actor.email, role: actor.role, alsoActsAs: actor.extraRoles }),
  },

  // ----- Leads -----
  {
    name: "find_leads",
    title: "Find leads",
    description: "Searches leads by name, company, phone, email, address or service, newest first. Use it to get a lead's id before changing it. Lead stages: " + LEAD_STAGES.join(", "),
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Text to look for. Leave empty to list the latest leads." },
        stage: { type: "string", enum: LEAD_STAGES },
        limit: { type: "integer", minimum: 1, maximum: 50, default: 20 },
      },
    },
    annotations: { readOnlyHint: true },
    run: async (args, { fs, origin }) => {
      const all = await fs.list("leads", has(args, "stage") ? { where: [["stage", "==", oneOf(args.stage, LEAD_STAGES, "stage")]] } : {});
      const q = str(args.query);
      const found = all.filter((l) => matches(l, ["name", "company", "email", "phone", "address", "service"], q)).sort(newest);
      return { count: found.length, leads: found.slice(0, Number(args.limit) || 20).map((l) => leadSummary(l, origin)) };
    },
  },
  {
    name: "get_lead",
    title: "Get a lead with its follow-ups",
    description: "All details of one lead, with its follow-up calls and meetings.",
    inputSchema: { type: "object", properties: { leadId: { type: "string" } }, required: ["leadId"] },
    annotations: { readOnlyHint: true },
    run: async (args, { fs, origin }) => {
      const id = need(args, "leadId");
      const lead = await mustGet(fs, `leads/${id}`, "lead");
      const followups = (await fs.list("followups", { where: [["leadId", "==", id]] })).sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`));
      return {
        ...leadSummary(lead, origin),
        address: lead.address ?? null,
        source: lead.source ?? null,
        notes: lead.notes ?? null,
        clientId: lead.clientId ?? null,
        followups: followups.map((f) => ({ id: f.id, date: f.date, time: f.time, mode: f.mode, goal: f.goal, status: f.status, points: f.points ?? null, summary: f.summary ?? null })),
      };
    },
  },
  {
    name: "create_lead",
    title: "Create a lead",
    description:
      "Adds a new lead, the same as Sales > Leads > Add. Like the app, it also adds the introduction call as the lead's first follow-up (done, if a first-call summary is given; otherwise scheduled for now). Check with find_leads first that the lead isn't already there.",
    inputSchema: {
      type: "object",
      properties: {
        ...leadFields,
        stage: { type: "string", enum: LEAD_STAGES, default: "new" },
        firstCallSummary: { type: "string", description: "What was discussed in the first call, if it already happened" },
      },
      required: ["name"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    run: async (args, ctx) => {
      const name = need(args, "name");
      const data: Data = { ...pick(args, ["company", "email", "phone", "address", "source", "service", "estimatedValue", "notes"]), name, stage: has(args, "stage") ? oneOf(args.stage, LEAD_STAGES, "stage") : "new" };
      const summary = str(args.firstCallSummary);
      const { date, time } = local();
      const id = newId();
      const followupId = newId();
      const record = { ...data, ...stamp(ctx.actor) };
      // As leadsModule.afterCreate: every new lead starts with its introduction call.
      const fu = {
        leadId: id,
        leadIdLabel: name,
        date,
        time,
        mode: "Phone call",
        goal: "Introduction Call",
        status: summary ? "done" : "scheduled",
        summary: summary || null,
        isFirstCall: true,
        ...stamp(ctx.actor),
      };
      // The lead, its first follow-up and both log entries are saved together, or not at all.
      await ctx.fs.commit([
        ctx.fs.create(`leads/${id}`, record),
        ctx.fs.log(ctx.actor, { action: "create", module: "leads", recordId: id, before: null, after: record }),
        ctx.fs.create(`followups/${followupId}`, fu),
        ctx.fs.log(ctx.actor, { action: "create", module: "followups", recordId: followupId, before: null, after: fu }),
      ]);
      return { created: leadSummary({ ...record, id }, ctx.origin), firstFollowup: { id: followupId, status: fu.status, date, time } };
    },
  },
  {
    name: "update_lead",
    title: "Update a lead",
    description:
      "Changes a lead's details or stage (for example: mark as contacted, add an address, update the phone). Only the fields given change. `appendNote` adds a dated line to the notes instead of replacing them. Marking a lead won does not create a client: that stays in the app (Convert to client).",
    inputSchema: {
      type: "object",
      properties: { leadId: { type: "string" }, ...leadFields, stage: { type: "string", enum: LEAD_STAGES }, appendNote: { type: "string" } },
      required: ["leadId"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    run: async (args, ctx) => {
      const id = need(args, "leadId");
      const before = await mustGet(ctx.fs, `leads/${id}`, "lead");
      const patch = pick(args, ["name", "company", "email", "phone", "address", "source", "service", "estimatedValue", "notes"]);
      if (has(args, "stage")) patch.stage = oneOf(args.stage, LEAD_STAGES, "stage");
      if (str(args.appendNote)) patch.notes = [str(patch.notes ?? before.notes), `${local().date}: ${str(args.appendNote)}`].filter(Boolean).join("\n");
      if (!Object.keys(patch).length) throw new Error("Nothing to change: give at least one field.");
      const after = await updateLogged(ctx, "leads", id, before, patch);
      return { updated: leadSummary({ ...after, id }, ctx.origin), changed: Object.keys(patch) };
    },
  },

  // ----- Follow-ups -----
  {
    name: "add_followup",
    title: "Add a follow-up to a lead",
    description: `Schedules (or records) a call or meeting with a lead. Statuses: ${FOLLOWUP_STATUSES.join(", ")}. Usual modes: ${DEFAULT_LISTS.followupModes.join(", ")}.`,
    inputSchema: {
      type: "object",
      properties: {
        leadId: { type: "string" },
        date: DATE,
        time: TIME,
        mode: { type: "string", description: "How it happens, e.g. Phone call, WhatsApp, Google Meet" },
        goal: { type: "string", description: "What the follow-up is for, e.g. Walk through the estimate" },
        points: { type: "string", description: "Points to discuss" },
        status: { type: "string", enum: FOLLOWUP_STATUSES, default: "scheduled" },
        summary: { type: "string", description: "Summary of the discussion, if it already happened" },
      },
      required: ["leadId", "date", "time", "mode", "goal"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    run: async (args, ctx) => {
      const leadId = need(args, "leadId");
      const lead = await mustGet(ctx.fs, `leads/${leadId}`, "lead");
      const data: Data = {
        leadId,
        leadIdLabel: lead.name,
        date: need(args, "date"),
        time: need(args, "time"),
        mode: need(args, "mode"),
        goal: need(args, "goal"),
        status: has(args, "status") ? oneOf(args.status, FOLLOWUP_STATUSES, "status") : "scheduled",
        ...pick(args, ["points", "summary"]),
      };
      const { id } = await createLogged(ctx, "followups", data);
      return { created: { id, lead: lead.name, date: data.date, time: data.time, mode: data.mode, goal: data.goal, status: data.status }, link: `${ctx.origin}/crm/leads/view?id=${leadId}` };
    },
  },
  {
    name: "update_followup",
    title: "Update a follow-up",
    description: "Marks a follow-up done (with the discussion summary), missed or rescheduled, or moves its date and time. Get its id from get_lead.",
    inputSchema: {
      type: "object",
      properties: { followupId: { type: "string" }, status: { type: "string", enum: FOLLOWUP_STATUSES }, summary: { type: "string" }, date: DATE, time: TIME, points: { type: "string" } },
      required: ["followupId"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    run: async (args, ctx) => {
      const id = need(args, "followupId");
      const before = await mustGet(ctx.fs, `followups/${id}`, "follow-up");
      const patch = pick(args, ["summary", "date", "time", "points"]);
      if (has(args, "status")) patch.status = oneOf(args.status, FOLLOWUP_STATUSES, "status");
      if (!Object.keys(patch).length) throw new Error("Nothing to change: give at least one field.");
      await updateLogged(ctx, "followups", id, before, patch);
      return { updated: id, changed: Object.keys(patch), link: `${ctx.origin}/crm/leads/view?id=${before.leadId}` };
    },
  },

  // ----- Clients and projects -----
  {
    name: "find_clients",
    title: "Find clients",
    description: "Searches client companies by name, contact person, email or city. Use it to get a client's id for a project or proposal.",
    inputSchema: { type: "object", properties: { query: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 50, default: 20 } } },
    annotations: { readOnlyHint: true },
    run: async (args, { fs, origin }) => {
      const found = (await fs.list("clients")).filter((c) => matches(c, ["name", "contactPerson", "email", "city", "industry"], str(args.query))).sort(newest);
      return {
        count: found.length,
        clients: found.slice(0, Number(args.limit) || 20).map((c) => ({ id: c.id, name: c.name, contactPerson: c.contactPerson ?? null, phone: c.phone ?? null, email: c.email ?? null, city: c.city ?? null, status: c.status, link: `${origin}/crm/clients/view?id=${c.id}` })),
      };
    },
  },
  {
    name: "find_projects",
    title: "Find projects",
    description: `Searches projects by name, code, client or manager. Statuses: ${PROJECT_STATUSES.join(", ")}.`,
    inputSchema: {
      type: "object",
      properties: { query: { type: "string" }, status: { type: "string", enum: PROJECT_STATUSES }, limit: { type: "integer", minimum: 1, maximum: 50, default: 20 } },
    },
    annotations: { readOnlyHint: true },
    run: async (args, { fs, origin }) => {
      const all = await fs.list("projects", has(args, "status") ? { where: [["status", "==", oneOf(args.status, PROJECT_STATUSES, "status")]] } : {});
      const found = all.filter((p) => matches(p, ["name", "code", "clientIdLabel", "managerIdLabel", "teamIdsLabel"], str(args.query))).sort(newest);
      return { count: found.length, projects: found.slice(0, Number(args.limit) || 20).map((p) => projectSummary(p, origin)) };
    },
  },
  {
    name: "create_project",
    title: "Create a project",
    description: `Adds a project, the same as Projects > Add. The person creating it becomes its project manager when they are an admin or project manager. Statuses: ${PROJECT_STATUSES.join(", ")}. Priorities: ${PROJECT_PRIORITIES.join(", ")}.`,
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        code: { type: "string", description: "e.g. FT-P-001" },
        clientId: { type: "string", description: "From find_clients" },
        startDate: DATE,
        dueDate: DATE,
        budget: { type: "number", description: "INR" },
        priority: { type: "string", enum: PROJECT_PRIORITIES, default: "medium" },
        status: { type: "string", enum: PROJECT_STATUSES, default: "planning" },
        description: { type: "string", description: "Scope / description" },
      },
      required: ["name"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    run: async (args, ctx) => {
      const data: Data = {
        name: need(args, "name"),
        ...pick(args, ["code", "dueDate", "budget", "description"]),
        startDate: str(args.startDate) || local().date,
        priority: has(args, "priority") ? oneOf(args.priority, PROJECT_PRIORITIES, "priority") : "medium",
        status: has(args, "status") ? oneOf(args.status, PROJECT_STATUSES, "status") : "planning",
        progress: 0,
      };
      if (str(args.clientId)) {
        const client = await mustGet(ctx.fs, `clients/${str(args.clientId)}`, "client");
        Object.assign(data, { clientId: client.id, clientIdLabel: client.name });
      }
      if (["admin", "project_manager"].includes(ctx.actor.role)) Object.assign(data, { managerId: ctx.actor.uid, managerIdLabel: ctx.actor.displayName });
      const { id, record } = await createLogged(ctx, "projects", data);
      return { created: projectSummary({ ...record, id }, ctx.origin) };
    },
  },
  {
    name: "update_project",
    title: "Update a project",
    description: `Changes a project's status, priority, dates, budget, code or description. Only the fields given change. Statuses: ${PROJECT_STATUSES.join(", ")}.`,
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        name: { type: "string" },
        code: { type: "string" },
        status: { type: "string", enum: PROJECT_STATUSES },
        priority: { type: "string", enum: PROJECT_PRIORITIES },
        startDate: DATE,
        dueDate: DATE,
        budget: { type: "number" },
        description: { type: "string" },
      },
      required: ["projectId"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    run: async (args, ctx) => {
      const id = need(args, "projectId");
      const before = await mustGet(ctx.fs, `projects/${id}`, "project");
      const patch = pick(args, ["name", "code", "startDate", "dueDate", "budget", "description"]);
      if (has(args, "status")) patch.status = oneOf(args.status, PROJECT_STATUSES, "status");
      if (has(args, "priority")) patch.priority = oneOf(args.priority, PROJECT_PRIORITIES, "priority");
      if (!Object.keys(patch).length) throw new Error("Nothing to change: give at least one field.");
      const after = await updateLogged(ctx, "projects", id, before, patch);
      return { updated: projectSummary({ ...after, id }, ctx.origin), changed: Object.keys(patch) };
    },
  },
  {
    name: "add_project_note",
    title: "Add a note to a project",
    description: "Adds a note under the project's Files & notes (for example meeting notes or credentials-free setup steps).",
    inputSchema: { type: "object", properties: { projectId: { type: "string" }, title: { type: "string" }, text: { type: "string" } }, required: ["projectId", "text"] },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    run: async (args, ctx) => {
      const projectId = need(args, "projectId");
      await mustGet(ctx.fs, `projects/${projectId}`, "project");
      const { id } = await createLogged(ctx, `projects/${projectId}/assets`, { kind: "note", title: str(args.title) || "Note", text: need(args, "text"), adminOnly: false }, { employeeId: false });
      return { created: id, link: `${ctx.origin}/projects/view?id=${projectId}` };
    },
  },
  {
    name: "upload_project_file",
    title: "Upload a file to a project",
    description:
      "Saves a file under the project's Files & notes. Give the file's contents as base64. Files up to 3 MB through Claude (larger files: upload in the app). Never upload passwords, keys or certificates here.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        fileName: { type: "string", description: "e.g. requirements.pdf" },
        contentBase64: { type: "string" },
        mimeType: { type: "string", description: "e.g. application/pdf" },
      },
      required: ["projectId", "fileName", "contentBase64"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    run: async (args, ctx) => {
      const projectId = need(args, "projectId");
      await mustGet(ctx.fs, `projects/${projectId}`, "project");
      const bytes = Buffer.from(need(args, "contentBase64"), "base64");
      if (!bytes.length) throw new Error("The file is empty.");
      if (bytes.length > 3 * 1024 * 1024) throw new Error("Files over 3 MB can't go through Claude. Upload it in the app instead.");
      const original = need(args, "fileName");
      const fileName = original.replace(/[^\w.\- ()]+/g, "_").slice(-120) || "file";
      const mime = str(args.mimeType) || "application/octet-stream";
      const id = newId();
      const path = `projects/${projectId}/${id}/${fileName}`;
      // Same place and rules as the app's uploads (storage.rules: projects/{projectId}/{assetId}/{name}).
      const host = useEmulators() ? "http://127.0.0.1:9199" : "https://firebasestorage.googleapis.com";
      const res = await fetch(`${host}/v0/b/${storageBucket()}/o?name=${encodeURIComponent(path)}`, {
        method: "POST",
        headers: { Authorization: `Firebase ${ctx.idToken}`, "Content-Type": mime },
        body: new Uint8Array(bytes),
        cache: "no-store",
      });
      if (!res.ok) throw new Error(res.status === 403 ? "Storage refused the file: your role may not add files to this project." : `Storage refused the file (${res.status}).`);
      const asset = { kind: "file", title: original, path, fileName, mime, size: bytes.length, adminOnly: false, ...stamp(ctx.actor, { employeeId: false }) };
      await ctx.fs.commit([ctx.fs.create(`projects/${projectId}/assets/${id}`, asset), ctx.fs.log(ctx.actor, { action: "create", module: "assets", recordId: id, before: null, after: asset })]);
      return { uploaded: fileName, size: bytes.length, link: `${ctx.origin}/projects/view?id=${projectId}` };
    },
  },

  // ----- Proposals / SOW -----
  {
    name: "get_proposal_format",
    title: "Get the proposal (SOW) JSON format",
    description: "Returns the instructions and an example of the ERP's proposal JSON (format fyntric-proposal). Read this before create_sow_from_json, and write the proposal JSON in exactly this format.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
    run: async (_args, { fs }) => ({ instructions: aiPrompt(await companyName(fs)) }),
  },
  {
    name: "create_sow_from_json",
    title: "Create a proposal / SOW from JSON",
    description:
      "Creates a draft proposal (Scope of Work & Commercial Quotation) from JSON in the fyntric-proposal format, linked to a lead, a client or a project, the same as Documents > Proposal from JSON. It stays a draft: nothing is sent to the client. Link at least one of leadId, clientId, projectId.",
    inputSchema: {
      type: "object",
      properties: {
        leadId: { type: "string" },
        clientId: { type: "string" },
        projectId: { type: "string" },
        proposal: { type: ["object", "string"], description: "The proposal JSON (object, or the JSON text)" },
      },
      required: ["proposal"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    run: async (args, ctx) => {
      const text = typeof args.proposal === "string" ? args.proposal : JSON.stringify(args.proposal ?? {});
      const parsed = parseProposalJson(text);
      const links: Data = {};
      let party: Party = { name: "" };
      if (str(args.leadId)) {
        const lead = await mustGet(ctx.fs, `leads/${str(args.leadId)}`, "lead");
        Object.assign(links, { leadId: lead.id, leadIdLabel: lead.name, clientId: lead.clientId ?? null, clientIdLabel: lead.clientIdLabel ?? null });
        party = { name: String(lead.company || lead.name || ""), contact: String(lead.name ?? ""), address: String(lead.address ?? ""), phone: String(lead.phone ?? ""), email: String(lead.email ?? "") };
      }
      if (str(args.projectId)) {
        const project = await mustGet(ctx.fs, `projects/${str(args.projectId)}`, "project");
        Object.assign(links, { projectId: project.id, projectIdLabel: project.name });
        if (!links.clientId && project.clientId) Object.assign(links, { clientId: project.clientId, clientIdLabel: project.clientIdLabel ?? null });
      }
      const clientId = str(args.clientId) || (typeof links.clientId === "string" ? links.clientId : "");
      if (clientId && !str(args.leadId)) {
        const client = await mustGet(ctx.fs, `clients/${clientId}`, "client");
        Object.assign(links, { clientId: client.id, clientIdLabel: client.name });
        party = { name: String(client.name ?? ""), contact: String(client.contactPerson ?? ""), address: String(client.address ?? ""), phone: String(client.phone ?? ""), email: String(client.email ?? "") };
      }
      if (!links.leadId && !links.clientId && !links.projectId) throw new Error("Link the proposal to a lead, a client or a project (leadId, clientId or projectId).");
      // As importProposal() in src/lib/proposalJson.ts: the lead's or client's saved details win; the JSON fills gaps.
      const fromJson = Object.fromEntries(Object.entries(parsed.client ?? {}).filter(([, v]) => v));
      const saved = Object.fromEntries(Object.entries(party).filter(([, v]) => v));
      const merged = { ...fromJson, ...saved } as Party;
      const data: Data = {
        kind: "proposal",
        number: docNumber(KINDS.proposal.prefix),
        status: "draft",
        party: { ...merged, name: merged.name ?? "" },
        leadId: null,
        leadIdLabel: null,
        clientId: null,
        clientIdLabel: null,
        projectId: null,
        projectIdLabel: null,
        ...links,
        version: 1,
        previousId: null,
        items: [],
        importedFrom: "json",
        ...(parsed.fields as Data),
      };
      const { id } = await createLogged(ctx, "documents", data, { employeeId: false });
      return { created: { id, number: data.number, title: data.title, status: "draft" }, thingsToCheck: parsed.notes, link: `${ctx.origin}/crm/documents/view?id=${id}` };
    },
  },
];

export const TOOLS_BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));
