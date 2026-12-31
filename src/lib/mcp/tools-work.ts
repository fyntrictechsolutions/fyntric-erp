import { breakMinutes, breaksOf, openBreak, workedHours, type WorkBreak } from "@/lib/attendanceBreaks";
import { daysInclusive } from "@/lib/format";
import { addDays } from "@/config/modules/options";
import { daysUntil, REMIND_DAYS } from "@/lib/recurring";
import { upcomingBirthdays } from "@/lib/birthdays";
import { newId, stamp, type Data } from "./firestore";
import {
  actsAs, createLogged, DATE, has, ifAllowed, local, matches, mustGet, need, oneOf, pick, readableProjects, str, updateLogged, type Tool, type ToolContext,
} from "./toolkit";

/**
 * Day-to-day work: the project task planner and delivery checklist, the team list, check-in / breaks /
 * check-out, leave, and a summary of the day. Same records and fields as the project page, the check-in card
 * and HR > Leave write.
 */

const TASK_STATUSES = ["todo", "in_progress", "in_review", "done"];
const TASK_LABEL: Record<string, string> = { todo: "To do", in_progress: "In progress", in_review: "In review", done: "Done" };
const LEAVE_TYPES = ["casual", "sick", "earned", "wfh", "unpaid"];
const WORK_MODES = ["office", "remote", "client_site"];
const OPEN_PROJECT = (p: Data) => p.status !== "completed" && p.status !== "cancelled";

const taskOut = (t: Data & { id: string }) => ({
  id: t.id,
  title: t.title,
  status: t.status,
  column: TASK_LABEL[String(t.status)] ?? t.status,
  assignee: t.assigneeName ?? null,
  assigneeId: t.assigneeId ?? null,
  dueDate: t.dueDate ?? null,
  notes: t.notes || null,
});

/** An employee by id or by name (a unique match among people who haven't left). */
async function findEmployee(ctx: ToolContext, idOrName: string): Promise<{ id: string; name: string }> {
  const direct = await ifAllowed(() => ctx.fs.get(`employees/${idOrName}`));
  if (direct) return { id: direct.id, name: String(direct.fullName ?? "") };
  const all = await ctx.fs.list("employees");
  const q = idOrName.toLowerCase();
  const found = all.filter((e) => e.status !== "exited" && String(e.fullName ?? "").toLowerCase().includes(q));
  if (found.length === 1) return { id: found[0].id, name: String(found[0].fullName ?? "") };
  if (!found.length) throw new Error(`No current employee matches "${idOrName}". Use find_team_members.`);
  throw new Error(`More than one employee matches "${idOrName}": ${found.map((e) => e.fullName).join(", ")}. Ask which one, then pass their id.`);
}

/** Keeps the project's progress in step with its task board (tasks done ÷ all tasks), as the project page does. */
async function syncProgress(ctx: ToolContext, projectId: string) {
  await ifAllowed(async () => {
    const tasks = await ctx.fs.list("tasks", { parent: `projects/${projectId}` });
    const progress = tasks.length ? Math.round((tasks.filter((t) => t.status === "done").length / tasks.length) * 100) : 0;
    const project = await ctx.fs.get(`projects/${projectId}`);
    if (project && Number(project.progress) !== progress) await ctx.fs.commit([ctx.fs.patch(`projects/${projectId}`, { progress, updatedAt: Date.now() })]);
  });
}

const nextOrder = (items: Data[], status?: string) => items.filter((t) => !status || t.status === status).reduce((m, t) => Math.max(m, Number(t.order) + 1 || 0), 0);

/** Today's attendance entry of the person using Claude. */
async function todaysEntry(ctx: ToolContext) {
  const rows = await ctx.fs.list("attendance", { where: [["userId", "==", ctx.actor.uid], ["date", "==", local().date]] });
  return rows[0] ?? null;
}

const closeOpen = (breaks: WorkBreak[], at: string) => breaks.map((b) => (b.end ? b : { ...b, end: at < b.start ? b.start : at }));

function dayOut(e: (Data & { id: string }) | null) {
  if (!e) return { checkedIn: false, status: "Not checked in yet" };
  const breaks = breaksOf(e);
  const onBreak = openBreak(e);
  return {
    checkedIn: true,
    date: e.date,
    checkIn: e.checkIn,
    checkOut: e.checkOut ?? null,
    workMode: e.workMode ?? null,
    breaks,
    breakMinutes: breakMinutes(breaks, e.checkOut ? undefined : local().time),
    hours: e.hours ?? null,
    status: e.checkOut ? `Done for the day: ${e.checkIn} to ${e.checkOut}` : onBreak ? `On a break since ${onBreak.start}` : `Working since ${e.checkIn}`,
  };
}

const ATTENDANCE_NOTE = "Times are taken from now (India time); a correction to an earlier time is done by an admin or project manager in the app.";

export const WORK_TOOLS: Tool[] = [
  // ----- Team -----
  {
    name: "find_team_members",
    title: "Find team members",
    description: "Searches employees by name, employee ID, designation or department, to assign a task or look someone up. Only roles that can see employees (admin, HR, project managers) can use it.",
    inputSchema: { type: "object", properties: { query: { type: "string" }, includeExited: { type: "boolean", default: false } } },
    annotations: { readOnlyHint: true },
    run: async (args, { fs }) => {
      const all = await fs.list("employees");
      const found = all
        .filter((e) => (args.includeExited || e.status !== "exited") && matches(e, ["fullName", "employeeCode", "designation", "department", "email"], str(args.query)))
        .sort((a, b) => String(a.fullName).localeCompare(String(b.fullName)));
      return { count: found.length, people: found.slice(0, 50).map((e) => ({ id: e.id, name: e.fullName, employeeCode: e.employeeCode ?? null, designation: e.designation ?? null, department: e.department ?? null, status: e.status })) };
    },
  },

  // ----- Task planner -----
  {
    name: "list_project_tasks",
    title: "List a project's tasks",
    description: "The project's task planner (To do, In progress, In review, Done) with who each task is assigned to and its due date. Filter by status or by assignee name.",
    inputSchema: { type: "object", properties: { projectId: { type: "string" }, status: { type: "string", enum: TASK_STATUSES }, assignee: { type: "string" } }, required: ["projectId"] },
    annotations: { readOnlyHint: true },
    run: async (args, ctx) => {
      const projectId = need(args, "projectId");
      const project = await mustGet(ctx.fs, `projects/${projectId}`, "project");
      const tasks = (await ctx.fs.list("tasks", { parent: `projects/${projectId}` }))
        .filter((t) => (!has(args, "status") || t.status === args.status) && matches(t, ["assigneeName"], str(args.assignee)))
        .sort((a, b) => TASK_STATUSES.indexOf(String(a.status)) - TASK_STATUSES.indexOf(String(b.status)) || Number(a.order) - Number(b.order));
      const count = (s: string) => tasks.filter((t) => t.status === s).length;
      return {
        project: project.name,
        counts: Object.fromEntries(TASK_STATUSES.map((s) => [TASK_LABEL[s], count(s)])),
        tasks: tasks.map(taskOut),
        link: `${ctx.origin}/projects/view?id=${projectId}`,
      };
    },
  },
  {
    name: "add_project_task",
    title: "Add a task to a project",
    description: "Adds a card to the project's task planner. Assign it by employee id or name (find_team_members), with an optional due date. Admins and project managers only.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        title: { type: "string" },
        notes: { type: "string" },
        assignee: { type: "string", description: "Employee id, or their name" },
        dueDate: DATE,
        status: { type: "string", enum: TASK_STATUSES, default: "todo" },
      },
      required: ["projectId", "title"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    run: async (args, ctx) => {
      const projectId = need(args, "projectId");
      await mustGet(ctx.fs, `projects/${projectId}`, "project");
      const status = has(args, "status") ? oneOf(args.status, TASK_STATUSES, "status") : "todo";
      const person = str(args.assignee) ? await findEmployee(ctx, str(args.assignee)) : null;
      const existing = await ctx.fs.list("tasks", { parent: `projects/${projectId}` });
      const data: Data = {
        title: need(args, "title"),
        notes: str(args.notes),
        status,
        assigneeId: person?.id ?? null,
        assigneeName: person?.name ?? null,
        dueDate: str(args.dueDate) || null,
        order: nextOrder(existing, status),
      };
      const { id } = await createLogged(ctx, `projects/${projectId}/tasks`, data, { employeeId: false });
      await syncProgress(ctx, projectId);
      return { created: taskOut({ ...data, id }), link: `${ctx.origin}/projects/view?id=${projectId}` };
    },
  },
  {
    name: "update_project_task",
    title: "Move or change a task",
    description:
      "Moves a task to another column (todo, in_progress, in_review, done) or changes its title, notes, assignee or due date. Team members can only move the tasks assigned to them; admins and project managers can change anything. Get the task id from list_project_tasks.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        taskId: { type: "string" },
        status: { type: "string", enum: TASK_STATUSES },
        title: { type: "string" },
        notes: { type: "string" },
        assignee: { type: "string", description: "Employee id or name; empty string to unassign" },
        dueDate: { type: ["string", "null"], description: "YYYY-MM-DD, or null to clear" },
      },
      required: ["projectId", "taskId"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    run: async (args, ctx) => {
      const projectId = need(args, "projectId");
      const taskId = need(args, "taskId");
      const path = `projects/${projectId}/tasks`;
      const before = await mustGet(ctx.fs, `${path}/${taskId}`, "task");
      const patch: Data = pick(args, ["title", "notes"]);
      if ("dueDate" in args) patch.dueDate = str(args.dueDate) || null;
      if ("assignee" in args) {
        const person = str(args.assignee) ? await findEmployee(ctx, str(args.assignee)) : null;
        Object.assign(patch, { assigneeId: person?.id ?? null, assigneeName: person?.name ?? null });
      }
      if (has(args, "status")) {
        patch.status = oneOf(args.status, TASK_STATUSES, "status");
        if (patch.status !== before.status) patch.order = nextOrder(await ctx.fs.list("tasks", { parent: `projects/${projectId}` }), String(patch.status));
      }
      if (!Object.keys(patch).length) throw new Error("Nothing to change: give at least one field.");
      const after = await updateLogged(ctx, path, taskId, before, patch);
      if ("status" in patch) await syncProgress(ctx, projectId);
      return { updated: taskOut({ ...after, id: taskId }), link: `${ctx.origin}/projects/view?id=${projectId}` };
    },
  },

  // ----- Delivery checklist -----
  {
    name: "get_delivery_checklist",
    title: "Get a project's delivery checklist",
    description: "The project's delivery checklist, in order, with what's done and who ticked it.",
    inputSchema: { type: "object", properties: { projectId: { type: "string" } }, required: ["projectId"] },
    annotations: { readOnlyHint: true },
    run: async (args, ctx) => {
      const projectId = need(args, "projectId");
      const project = await mustGet(ctx.fs, `projects/${projectId}`, "project");
      const items = (await ctx.fs.list("checklist", { parent: `projects/${projectId}` })).sort((a, b) => Number(a.order) - Number(b.order));
      return {
        project: project.name,
        done: `${items.filter((i) => i.done).length} of ${items.length}`,
        items: items.map((i) => ({ id: i.id, text: i.text, done: Boolean(i.done), doneBy: i.doneBy ?? null })),
        link: `${ctx.origin}/projects/view?id=${projectId}`,
      };
    },
  },
  {
    name: "add_checklist_items",
    title: "Add items to a delivery checklist",
    description: "Adds one or more items (not done yet) to the end of the project's delivery checklist.",
    inputSchema: { type: "object", properties: { projectId: { type: "string" }, items: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 50 } }, required: ["projectId", "items"] },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    run: async (args, ctx) => {
      const projectId = need(args, "projectId");
      await mustGet(ctx.fs, `projects/${projectId}`, "project");
      const texts = (Array.isArray(args.items) ? args.items : []).map(str).filter(Boolean);
      if (!texts.length) throw new Error("Give at least one item.");
      let order = nextOrder(await ctx.fs.list("checklist", { parent: `projects/${projectId}` }));
      const writes = [];
      const ids: string[] = [];
      for (const text of texts) {
        const id = newId();
        ids.push(id);
        const record = { text, done: false, order: order++, doneBy: null, doneAt: null, ...stamp(ctx.actor, { employeeId: false }) };
        writes.push(ctx.fs.create(`projects/${projectId}/checklist/${id}`, record), ctx.fs.log(ctx.actor, { action: "create", module: "checklist", recordId: id, before: null, after: record }));
      }
      await ctx.fs.commit(writes);
      return { added: texts.length, ids, link: `${ctx.origin}/projects/view?id=${projectId}` };
    },
  },
  {
    name: "tick_checklist_item",
    title: "Tick (or untick) a checklist item",
    description: "Marks a delivery checklist item done, or not done. Get the item id from get_delivery_checklist.",
    inputSchema: { type: "object", properties: { projectId: { type: "string" }, itemId: { type: "string" }, done: { type: "boolean", default: true } }, required: ["projectId", "itemId"] },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    run: async (args, ctx) => {
      const projectId = need(args, "projectId");
      const itemId = need(args, "itemId");
      const path = `projects/${projectId}/checklist`;
      const before = await mustGet(ctx.fs, `${path}/${itemId}`, "checklist item");
      const done = args.done !== false;
      await updateLogged(ctx, path, itemId, before, { done, doneBy: done ? ctx.actor.displayName : null, doneAt: done ? Date.now() : null });
      return { item: before.text, done, link: `${ctx.origin}/projects/view?id=${projectId}` };
    },
  },

  // ----- My day -----
  {
    name: "my_day",
    title: "My attendance today",
    description: "Whether the person using Claude has checked in today, their breaks, and hours so far.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
    run: async (_args, ctx) => dayOut(await todaysEntry(ctx)),
  },
  {
    name: "check_in",
    title: "Check in for today",
    description: `Checks the person in for today at the current time, like the Check in button. Work modes: ${WORK_MODES.join(", ")}. ${ATTENDANCE_NOTE}`,
    inputSchema: { type: "object", properties: { workMode: { type: "string", enum: WORK_MODES, default: "office" }, notes: { type: "string" } } },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    run: async (args, ctx) => {
      if (await todaysEntry(ctx)) throw new Error("You've already checked in today. Use my_day to see it.");
      const { date, time } = local();
      const data: Data = { date, checkIn: time, workMode: has(args, "workMode") ? oneOf(args.workMode, WORK_MODES, "workMode") : "office", ...pick(args, ["notes"]) };
      const { id, record } = await createLogged(ctx, "attendance", data);
      return dayOut({ ...record, id });
    },
  },
  {
    name: "take_break",
    title: "Take a break",
    description: `Starts a break now, like Take a break. ${ATTENDANCE_NOTE}`,
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    run: async (_args, ctx) => {
      const e = await todaysEntry(ctx);
      if (!e) throw new Error("You haven't checked in today.");
      if (e.checkOut) throw new Error("You've already checked out today.");
      if (openBreak(e)) throw new Error(`You're already on a break since ${openBreak(e)!.start}.`);
      const after = await updateLogged(ctx, "attendance", e.id, e, { breaks: [...breaksOf(e), { start: local().time, end: null }] });
      return dayOut({ ...after, id: e.id });
    },
  },
  {
    name: "resume_work",
    title: "Resume work after a break",
    description: `Ends the current break now, like Resume work. ${ATTENDANCE_NOTE}`,
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    run: async (_args, ctx) => {
      const e = await todaysEntry(ctx);
      if (!e || !openBreak(e)) throw new Error("You're not on a break.");
      const after = await updateLogged(ctx, "attendance", e.id, e, { breaks: closeOpen(breaksOf(e), local().time) });
      return dayOut({ ...after, id: e.id });
    },
  },
  {
    name: "check_out",
    title: "Check out for today",
    description: `Checks the person out now (ending a break if they're on one) and works out the hours less breaks, like Check out. This can't be undone by the person; ask them first. ${ATTENDANCE_NOTE}`,
    inputSchema: { type: "object", properties: { notes: { type: "string", description: "Optional note for the day" } } },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    run: async (args, ctx) => {
      const e = await todaysEntry(ctx);
      if (!e) throw new Error("You haven't checked in today.");
      if (e.checkOut) throw new Error(`You already checked out at ${e.checkOut}.`);
      const out = local().time;
      const closed = closeOpen(breaksOf(e), out);
      const patch: Data = { checkOut: out, breaks: closed, breakMinutes: breakMinutes(closed), hours: workedHours(e.checkIn, out, closed) ?? null };
      if (str(args.notes)) patch.notes = [str(e.notes), str(args.notes)].filter(Boolean).join("\n");
      const after = await updateLogged(ctx, "attendance", e.id, e, patch);
      return dayOut({ ...after, id: e.id });
    },
  },

  // ----- Leave -----
  {
    name: "apply_leave",
    title: "Apply for leave",
    description: `Sends a leave request for the person using Claude, as HR > Leave > Apply. It waits for HR's approval. Types: ${LEAVE_TYPES.join(", ")} (wfh = work from home).`,
    inputSchema: {
      type: "object",
      properties: { leaveType: { type: "string", enum: LEAVE_TYPES }, fromDate: DATE, toDate: DATE, reason: { type: "string" } },
      required: ["leaveType", "fromDate", "toDate", "reason"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    run: async (args, ctx) => {
      const fromDate = need(args, "fromDate");
      const toDate = need(args, "toDate");
      const days = daysInclusive(fromDate, toDate);
      if (!days) throw new Error("The leave must end on or after the day it starts.");
      const data: Data = { leaveType: oneOf(args.leaveType, LEAVE_TYPES, "leaveType"), fromDate, toDate, days, reason: need(args, "reason"), status: "pending" };
      const { id } = await createLogged(ctx, "leave", data);
      return { created: { id, ...data }, link: `${ctx.origin}/hr/leave` };
    },
  },
  {
    name: "find_leave_requests",
    title: "Find leave requests",
    description: "Leave requests: HR and admins see everyone's (e.g. pending ones to approve); others see their own. Statuses: pending, approved, rejected.",
    inputSchema: { type: "object", properties: { status: { type: "string", enum: ["pending", "approved", "rejected"] }, person: { type: "string", description: "Name to look for" }, from: { ...DATE, description: "Only leave that ends on or after this date" } } },
    annotations: { readOnlyHint: true },
    run: async (args, ctx) => {
      const seesAll = actsAs(ctx.actor, "admin", "hr_manager", "project_manager", "viewer");
      const rows = await ctx.fs.list("leave", seesAll ? (has(args, "status") ? { where: [["status", "==", str(args.status)]] } : {}) : { where: [["userId", "==", ctx.actor.uid]] });
      const found = rows
        .filter((l) => (!has(args, "status") || l.status === args.status) && (!str(args.from) || String(l.toDate) >= str(args.from)) && matches(l, ["userName"], str(args.person)))
        .sort((a, b) => String(b.fromDate).localeCompare(String(a.fromDate)));
      return {
        count: found.length,
        requests: found.slice(0, 50).map((l) => ({ id: l.id, person: l.userName, leaveType: l.leaveType, fromDate: l.fromDate, toDate: l.toDate, days: l.days, reason: l.reason, status: l.status, reviewedBy: l.reviewedBy ?? null, reviewNote: l.reviewNote ?? null })),
        link: `${ctx.origin}/hr/leave`,
      };
    },
  },
  {
    name: "review_leave",
    title: "Approve or reject a leave request",
    description: "HR and admins approve or reject a pending leave request, with an optional note to the employee. Ask the person before deciding for them.",
    inputSchema: { type: "object", properties: { leaveId: { type: "string" }, decision: { type: "string", enum: ["approved", "rejected"] }, note: { type: "string" } }, required: ["leaveId", "decision"] },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    run: async (args, ctx) => {
      const id = need(args, "leaveId");
      const before = await mustGet(ctx.fs, `leave/${id}`, "leave request");
      if (before.status !== "pending") throw new Error(`This request is already ${before.status}.`);
      const patch: Data = { status: oneOf(args.decision, ["approved", "rejected"], "decision"), reviewedBy: ctx.actor.displayName, ...(str(args.note) ? { reviewNote: str(args.note) } : {}) };
      await updateLogged(ctx, "leave", id, before, patch);
      return { updated: id, person: before.userName, status: patch.status, link: `${ctx.origin}/hr/leave` };
    },
  },

  // ----- Daily summary -----
  {
    name: "daily_summary",
    title: "Summary of the day",
    description:
      "One look at the day for the person using Claude: their check-in, follow-ups due today and overdue, project tasks overdue or due soon (theirs, or all for managers), invoices overdue or due this week, recurring charges coming up, pending leave to approve, who's checked in today, and team birthdays in the next 7 days. Each part appears only if their role can see it.",
    inputSchema: { type: "object", properties: { daysAhead: { type: "integer", minimum: 0, maximum: 14, default: 3, description: "How far ahead to count tasks and invoices as due soon" } } },
    annotations: { readOnlyHint: true },
    run: async (args, ctx) => {
      const { fs, actor, origin } = ctx;
      const today = local().date;
      const ahead = addDays(today, Math.min(14, Math.max(0, Number(args.daysAhead ?? 3) || 0)));
      const out: Data = { date: today, me: { name: actor.displayName, role: actor.role } };

      out.myAttendance = await ifAllowed(async () => dayOut(await todaysEntry(ctx)));

      if (actsAs(actor, "admin", "sales", "project_manager")) {
        out.followups = await ifAllowed(async () => {
          const open = (await fs.list("followups", { where: [["status", "==", "scheduled"]] })).filter((f) => String(f.date) <= today);
          const row = (f: Data & { id: string }) => ({ lead: f.leadIdLabel, date: f.date, time: f.time, mode: f.mode, goal: f.goal, followupId: f.id, link: `${origin}/crm/leads/view?id=${f.leadId}` });
          return {
            today: open.filter((f) => f.date === today).sort((a, b) => String(a.time).localeCompare(String(b.time))).map(row),
            overdue: open.filter((f) => String(f.date) < today).sort((a, b) => String(a.date).localeCompare(String(b.date))).map(row),
          };
        });
      }

      out.tasks = await ifAllowed(async () => {
        const manages = actsAs(actor, "admin", "project_manager");
        const projects = (await readableProjects(ctx)).filter(OPEN_PROJECT);
        const due: Data[] = [];
        let assignedToMe = 0;
        for (const p of projects.slice(0, 40)) {
          const tasks = (await ifAllowed(() => fs.list("tasks", { parent: `projects/${p.id}` }))) ?? [];
          for (const t of tasks) {
            if (t.status === "done") continue;
            const mine = Boolean(actor.employeeId) && t.assigneeId === actor.employeeId;
            if (mine) assignedToMe++;
            if (!(mine || manages) || !t.dueDate || String(t.dueDate) > ahead) continue;
            due.push({ project: p.name, ...taskOut(t), overdue: String(t.dueDate) < today, link: `${origin}/projects/view?id=${p.id}` });
          }
        }
        due.sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)));
        return { scope: manages ? "all open projects" : "tasks assigned to me", openTasksAssignedToMe: assignedToMe, dueOrOverdue: due.slice(0, 40) };
      });

      if (actsAs(actor, "admin", "sales", "project_manager", "hr_manager", "investor", "viewer")) {
        out.invoices = await ifAllowed(async () => {
          const open = (await fs.list("invoices")).filter((i) => ["sent", "partial", "overdue"].includes(String(i.status)) && Number(i.balance ?? i.total) > 0 && i.dueDate && String(i.dueDate) <= ahead);
          return open
            .sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)))
            .map((i) => ({ number: i.invoiceNumber, client: i.clientIdLabel ?? null, dueDate: i.dueDate, balance: i.balance ?? i.total, overdue: String(i.dueDate) < today, link: `${origin}/finance/invoices/view?id=${i.id}` }));
        });
      }
      if (actsAs(actor, "admin", "sales", "investor", "viewer")) {
        out.recurringDue = await ifAllowed(async () =>
          (await fs.list("recurring", { where: [["status", "==", "active"]] }))
            .filter((r) => daysUntil(r.nextDue, today) <= REMIND_DAYS)
            .sort((a, b) => String(a.nextDue).localeCompare(String(b.nextDue)))
            .map((r) => ({ id: r.id, title: r.title, client: r.clientIdLabel ?? null, nextDue: r.nextDue, total: r.total ?? null })),
        );
      }
      if (actsAs(actor, "admin", "hr_manager")) {
        out.leaveToApprove = await ifAllowed(async () =>
          (await fs.list("leave", { where: [["status", "==", "pending"]] })).map((l) => ({ id: l.id, person: l.userName, leaveType: l.leaveType, fromDate: l.fromDate, toDate: l.toDate, days: l.days })),
        );
      }
      if (actsAs(actor, "admin", "hr_manager", "project_manager")) {
        out.teamToday = await ifAllowed(async () => {
          const entries = await fs.list("attendance", { where: [["date", "==", today]] });
          const onLeave = (await fs.list("leave", { where: [["status", "==", "approved"]] })).filter((l) => String(l.fromDate) <= today && String(l.toDate) >= today);
          return {
            checkedIn: entries.map((e) => ({ name: e.userName, checkIn: e.checkIn, checkOut: e.checkOut ?? null, onBreak: Boolean(openBreak(e)), workMode: e.workMode ?? null })),
            onLeave: onLeave.map((l) => ({ name: l.userName, leaveType: l.leaveType, until: l.toDate })),
          };
        });
        out.birthdays = await ifAllowed(async () =>
          upcomingBirthdays(await fs.list("employees"), today).map((b) => ({ name: b.person.fullName, date: b.on, inDays: b.inDays, turns: b.turns })),
        );
      }
      return out;
    },
  },
];
