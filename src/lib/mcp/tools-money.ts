import { CURRENCIES, currencyOf, formatMoney } from "@/lib/currency";
import { invoicesModule, recurringModule } from "@/config/modules/finance";
import { addDays, docNumber } from "@/config/modules/options";
import { estimatesModule, ESTIMATE_STATUS } from "@/config/modules/sales";
import type { Billing, LineItem } from "@/config/modules/types";
import { DEFAULT_APP, DEFAULT_BUSINESS, DEFAULT_LISTS } from "@/config/settingsDefaults";
import { BILLING_GROUPS, DISCOUNT_FIELDS, discountsOf, groupedTotals } from "@/lib/lineItems";
import { linesForPeriod, nextDueAfter, periodLabel, type Frequency } from "@/lib/recurring";
import { newId, stamp, type Data } from "./firestore";
import {
  actsAs, createLogged, DATE, has, ifAllowed, local, matches, mustGet, need, newest, oneOf, pick, round2, settingsOf, str, updateLogged, type Tool, type ToolContext,
} from "./toolkit";

/**
 * Money: quick estimates, invoices, payments received, recurring billing and expenses. The totals are worked
 * out the same way as the app's forms (estimatesModule / invoicesModule / recurringModule beforeSave), and a
 * payment updates its invoice's paid amount, balance and status like recalcPaid. Nothing is sent to a client.
 */

const BILLINGS: Billing[] = ["once", "annually", "monthly"];
const INVOICE_STATUSES = ["draft", "sent", "partial", "paid", "overdue", "cancelled"];
const ESTIMATE_STATUSES = ESTIMATE_STATUS.map((o) => o.value);

const ITEM_SCHEMA = {
  type: "object",
  properties: {
    name: { type: "string" },
    description: { type: "string" },
    qty: { type: "number", default: 1 },
    unit: { type: "string", description: "e.g. Nos, Hours, Month, Year" },
    rate: { type: "number", description: "Price per unit before GST, INR" },
    taxRate: { type: "number", description: "GST %, default from Settings (usually 18)" },
    billing: { type: "string", enum: BILLINGS, description: "once (default), annually or monthly" },
    productId: { type: "string", description: "From find_products, optional" },
  },
  required: ["name", "rate"],
};

/** Line items as the app's item editor saves them. */
function itemsOf(raw: unknown, defaultTax: number): LineItem[] {
  if (!Array.isArray(raw) || !raw.length) return [];
  return raw.map((x, i) => {
    const it = (x ?? {}) as Record<string, unknown>;
    const name = str(it.name);
    if (!name) throw new Error(`Item ${i + 1} needs a name.`);
    const qty = Number(it.qty ?? 1);
    const rate = Number(it.rate);
    if (!(qty > 0) || !(rate >= 0)) throw new Error(`Item ${i + 1} (${name}) needs a quantity above 0 and a rate of 0 or more.`);
    const taxRate = it.taxRate === undefined || it.taxRate === null ? defaultTax : Number(it.taxRate);
    const billing = it.billing ? (oneOf(it.billing, BILLINGS, `items[${i}].billing`) as Billing) : "once";
    return {
      ...(str(it.productId) ? { productId: str(it.productId) } : {}),
      name,
      description: str(it.description),
      qty,
      unit: str(it.unit) || (billing === "annually" ? "Year" : billing === "monthly" ? "Month" : "Nos"),
      rate,
      taxRate,
      amount: round2(qty * rate),
      billing,
    };
  });
}

const money = (n: unknown) => (typeof n === "number" ? n : null);

const invoiceOut = (i: Data & { id: string }, origin: string) => ({
  id: i.id,
  number: i.invoiceNumber,
  client: i.clientIdLabel ?? null,
  project: i.projectIdLabel ?? null,
  issueDate: i.issueDate ?? null,
  dueDate: i.dueDate ?? null,
  total: money(i.total),
  paid: money(i.amountPaid),
  balance: money(i.balance),
  currency: currencyOf(i),
  status: i.status,
  link: `${origin}/finance/invoices/view?id=${i.id}`,
});

const CURRENCY_ARGS = {
  currency: { type: "string", enum: CURRENCIES.map((c) => c.code), description: "Currency of every amount (default INR)" },
  fxRate: { type: "number", exclusiveMinimum: 0, description: "Rupees for 1 unit of the currency. Required when currency isn't INR (reports and the dashboard show everything in ₹)." },
} as const;

/** The currency and exchange rate given (or inherited), checked like the app's form. */
function currencyArgs(args: Record<string, unknown>, inherited?: Data): { currency: string; fxRate: number | null } {
  const raw = str(args.currency).trim().toUpperCase() || (inherited ? currencyOf(inherited) : "INR");
  if (!CURRENCIES.some((c) => c.code === raw)) throw new Error(`Unknown currency ${raw}. Use one of ${CURRENCIES.map((c) => c.code).join(", ")}.`);
  if (raw === "INR") return { currency: raw, fxRate: null };
  const rate = has(args, "fxRate") ? Number(args.fxRate) : inherited && currencyOf(inherited) === raw ? Number(inherited.fxRate) || 0 : 0;
  if (!(rate > 0)) throw new Error(`Give fxRate: how many rupees 1 ${raw} is worth, for reports in ₹.`);
  return { currency: raw, fxRate: rate };
}

async function settings(ctx: ToolContext) {
  const [business, app] = await Promise.all([settingsOf(ctx.fs, "business", DEFAULT_BUSINESS), settingsOf(ctx.fs, "app", DEFAULT_APP)]);
  return { business, app, lists: DEFAULT_LISTS };
}

/** What the app's module beforeSave needs as its second argument. */
const saveCtx = (s: Awaited<ReturnType<typeof settings>>) => ({ settings: s, profile: undefined }) as unknown as Parameters<NonNullable<typeof invoicesModule.beforeSave>>[1];

export const MONEY_TOOLS: Tool[] = [
  // ----- Products and quick estimates -----
  {
    name: "find_products",
    title: "Find products and services",
    description: "Searches the price list (Sales > Products & services): name, price before GST, GST %, unit and whether it's billed monthly or yearly. Use it to fill quick estimate or invoice lines.",
    inputSchema: { type: "object", properties: { query: { type: "string" } } },
    annotations: { readOnlyHint: true },
    run: async (args, { fs }) => {
      const found = (await fs.list("products")).filter((p) => p.status !== "inactive" && matches(p, ["name", "category", "code", "description"], str(args.query)));
      return {
        count: found.length,
        products: found.slice(0, 50).map((p) => ({
          id: p.id,
          name: p.name,
          category: p.category ?? null,
          price: p.price,
          taxRate: p.taxRate ?? null,
          unit: p.unit ?? null,
          billing: p.isSubscription ? p.billingCycle : "once",
          description: p.description ?? null,
        })),
      };
    },
  },
  {
    name: "create_quick_estimate",
    title: "Create a quick estimate",
    description:
      "Creates a draft quick estimate for a lead, as Sales > Quick estimates > Add: line items (one-time, yearly or monthly), a discount per kind of charge, validity and terms from Settings unless given. Totals and GST are worked out by the ERP. It stays a draft; nothing is sent.",
    inputSchema: {
      type: "object",
      properties: {
        leadId: { type: "string" },
        title: { type: "string", description: "e.g. Website redesign" },
        items: { type: "array", items: ITEM_SCHEMA, minItems: 1 },
        discountOnce: { type: "number", description: "Off the one-time total, before GST (in the estimate's currency)" },
        discountAnnually: { type: "number", description: "Off each year's charge, before GST" },
        discountMonthly: { type: "number", description: "Off each month's charge, before GST" },
        ...CURRENCY_ARGS,
        issueDate: DATE,
        validUntil: DATE,
        notes: { type: "string", description: "Notes for the client" },
        terms: { type: "string" },
      },
      required: ["leadId", "items"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    run: async (args, ctx) => {
      const lead = await mustGet(ctx.fs, `leads/${need(args, "leadId")}`, "lead");
      const s = await settings(ctx);
      const items = itemsOf(args.items, s.app.defaultTaxRate);
      if (!items.length) throw new Error("Add at least one item.");
      const issueDate = str(args.issueDate) || local().date;
      const input: Data = {
        leadId: lead.id,
        leadIdLabel: lead.name,
        title: str(args.title) || null,
        issueDate,
        validUntil: str(args.validUntil) || addDays(issueDate, s.app.estimateValidityDays),
        status: "draft",
        items,
        notes: str(args.notes),
        terms: has(args, "terms") ? str(args.terms) : s.app.estimateTerms,
        ...currencyArgs(args),
      };
      for (const g of BILLING_GROUPS) input[DISCOUNT_FIELDS[g.key]] = has(args, DISCOUNT_FIELDS[g.key]) ? Number(args[DISCOUNT_FIELDS[g.key]]) : null;
      const data = estimatesModule.beforeSave!(input, saveCtx(s)) as Data;
      const { id } = await createLogged(ctx, "estimates", data);
      const groups = groupedTotals(items, discountsOf(data)).map((g) => ({ charges: g.label, subtotal: g.subtotal, discount: g.discount, gst: g.taxTotal, total: g.total }));
      return { created: { id, number: data.estimateNumber, lead: lead.name, status: "draft", validUntil: data.validUntil }, totals: groups, link: `${ctx.origin}/crm/estimates/view?id=${id}` };
    },
  },
  {
    name: "update_estimate_status",
    title: "Change a quick estimate's status",
    description: `Marks a quick estimate sent, approved, rejected, revision requested or expired. Statuses: ${ESTIMATE_STATUSES.join(", ")}. Find it with find_documents (leadId).`,
    inputSchema: { type: "object", properties: { estimateId: { type: "string" }, status: { type: "string", enum: ESTIMATE_STATUSES } }, required: ["estimateId", "status"] },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    run: async (args, ctx) => {
      const id = need(args, "estimateId");
      const before = await mustGet(ctx.fs, `estimates/${id}`, "quick estimate");
      const status = oneOf(args.status, ESTIMATE_STATUSES, "status");
      await updateLogged(ctx, "estimates", id, before, { status, ...(status === "sent" && !before.sentAt ? { sentAt: Date.now() } : {}) });
      return { updated: id, number: before.estimateNumber, status, link: `${ctx.origin}/crm/estimates/view?id=${id}` };
    },
  },

  // ----- Invoices -----
  {
    name: "find_invoices",
    title: "Find invoices",
    description: `Searches invoices by number, client or project. dueWithinDays lists unpaid invoices due within that many days, overdue ones included. Statuses: ${INVOICE_STATUSES.join(", ")}.`,
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        clientId: { type: "string" },
        status: { type: "string", enum: INVOICE_STATUSES },
        unpaidOnly: { type: "boolean" },
        dueWithinDays: { type: "integer", minimum: 0, maximum: 365 },
        limit: { type: "integer", minimum: 1, maximum: 50, default: 20 },
      },
    },
    annotations: { readOnlyHint: true },
    run: async (args, ctx) => {
      const where: [string, "==", unknown][] = str(args.clientId) ? [["clientId", "==", str(args.clientId)]] : has(args, "status") ? [["status", "==", oneOf(args.status, INVOICE_STATUSES, "status")]] : [];
      const today = local().date;
      const until = has(args, "dueWithinDays") ? addDays(today, Number(args.dueWithinDays)) : null;
      const unpaid = (i: Data) => ["sent", "partial", "overdue"].includes(String(i.status)) && Number(i.balance ?? i.total) > 0;
      const found = (await ctx.fs.list("invoices", { where }))
        .filter((i) => (!has(args, "status") || i.status === args.status) && matches(i, ["invoiceNumber", "clientIdLabel", "projectIdLabel"], str(args.query)))
        .filter((i) => (!args.unpaidOnly && !until) || unpaid(i))
        .filter((i) => !until || (i.dueDate && String(i.dueDate) <= until))
        .sort(until ? (a, b) => String(a.dueDate).localeCompare(String(b.dueDate)) : newest);
      const due = found.filter(unpaid).reduce((t, i) => t + (Number(i.balance) || 0), 0);
      return {
        count: found.length,
        balanceDueOfThese: round2(due),
        invoices: found.slice(0, Number(args.limit) || 20).map((i) => ({ ...invoiceOut(i, ctx.origin), overdue: unpaid(i) && Boolean(i.dueDate) && String(i.dueDate) < today })),
      };
    },
  },
  {
    name: "get_invoice",
    title: "Get an invoice with its payments",
    description: "One invoice with its lines, totals and the payments received against it.",
    inputSchema: { type: "object", properties: { invoiceId: { type: "string" } }, required: ["invoiceId"] },
    annotations: { readOnlyHint: true },
    run: async (args, ctx) => {
      const inv = await mustGet(ctx.fs, `invoices/${need(args, "invoiceId")}`, "invoice");
      const payments = (await ifAllowed(() => ctx.fs.list("payments", { where: [["invoiceId", "==", inv.id]] }))) ?? [];
      return {
        ...invoiceOut(inv, ctx.origin),
        items: Array.isArray(inv.items) ? inv.items : [],
        discount: inv.discount ?? null,
        beforeGst: inv.amount ?? null,
        gst: inv.taxTotal ?? null,
        notes: inv.notes ?? null,
        payments: payments.map((p) => ({ id: p.id, receiptNumber: p.receiptNumber, date: p.date, amount: p.amount, mode: p.mode ?? null, reference: p.reference ?? null })),
      };
    },
  },
  {
    name: "create_invoice",
    title: "Create a draft invoice",
    description:
      "Creates a DRAFT invoice, as Finance > Invoices > Add. Either give the lines yourself, or fill them from a quick estimate (estimateId: its one-time lines and discount; yearly and monthly lines can go to Recurring billing from recurringFirstDue), or bill the next period of a recurring charge (recurringId: its next billing date moves on). The client is required (from the estimate's converted lead if not given). It stays a draft: the person checks it and sends it from the app. Ask before creating.",
    inputSchema: {
      type: "object",
      properties: {
        clientId: { type: "string" },
        projectId: { type: "string" },
        estimateId: { type: "string" },
        recurringId: { type: "string" },
        recurringFirstDue: { ...DATE, description: "With estimateId: first billing date for its yearly / monthly lines. Leave out to not schedule them." },
        items: { type: "array", items: ITEM_SCHEMA },
        discount: { type: "number", description: "Off before GST (one-time lines), in the invoice's currency" },
        ...CURRENCY_ARGS,
        issueDate: DATE,
        dueDate: DATE,
        notes: { type: "string" },
      },
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    run: async (args, ctx) => {
      const s = await settings(ctx);
      const v: Data = { issueDate: str(args.issueDate) || local().date, dueDate: str(args.dueDate) || null, notes: str(args.notes), status: "draft" };
      const extra: string[] = [];
      let pending: { frequency: Frequency; items: LineItem[]; discount: number }[] = [];
      let recurring: (Data & { id: string }) | null = null;

      if (str(args.estimateId) && str(args.recurringId)) throw new Error("Give estimateId or recurringId, not both.");
      if (str(args.estimateId)) {
        const est = await mustGet(ctx.fs, `estimates/${str(args.estimateId)}`, "quick estimate");
        const groups = groupedTotals(est.items as LineItem[] | undefined, discountsOf(est));
        const once = groups.find((g) => g.key === "once");
        pending = groups.filter((g) => g.key !== "once").map((g) => ({ frequency: g.key as Frequency, items: g.items.map((x) => ({ ...x.item })), discount: g.discount }));
        Object.assign(v, { estimateId: est.id, estimateIdLabel: est.estimateNumber ?? null, items: once ? once.items.map((x) => ({ ...x.item })) : [], discount: once?.discount || null });
        if (!str(args.notes) && est.notes) v.notes = est.notes;
        Object.assign(v, { currencyFrom: est.currency ?? null, fxRateFrom: est.fxRate ?? null });
        if (!once) extra.push(`${String(est.estimateNumber)} has no one-time charges.`);
        const lead = est.leadId ? await ifAllowed(() => ctx.fs.get(`leads/${String(est.leadId)}`)) : null;
        if (!str(args.clientId) && lead?.clientId) Object.assign(v, { clientId: lead.clientId, clientIdLabel: lead.clientIdLabel ?? null });
      }
      if (str(args.recurringId)) {
        recurring = await mustGet(ctx.fs, `recurring/${str(args.recurringId)}`, "recurring charge");
        const start = String(recurring.nextDue || local().date);
        Object.assign(v, {
          recurringId: recurring.id,
          recurringPeriodStart: start,
          items: linesForPeriod(recurring.items as LineItem[] | undefined, start, recurring.frequency),
          discount: recurring.discount ?? null,
          clientId: recurring.clientId ?? null,
          clientIdLabel: recurring.clientIdLabel ?? null,
          projectId: recurring.projectId ?? null,
          projectIdLabel: recurring.projectIdLabel ?? null,
        });
        extra.push(`Billed ${String(recurring.title)} for ${periodLabel(start, recurring.frequency)}; its next billing date moves to ${nextDueAfter(start, recurring.frequency)}.`);
      }
      // From an estimate or recurring charge, the invoice keeps its currency unless another is given.
      const source = (str(args.estimateId) ? { currency: v.currencyFrom, fxRate: v.fxRateFrom } : recurring) as Data | null;
      delete v.currencyFrom;
      delete v.fxRateFrom;
      Object.assign(v, currencyArgs(args, source ?? undefined));
      if (Array.isArray(args.items) && args.items.length) v.items = itemsOf(args.items, s.app.defaultTaxRate);
      if (has(args, "discount")) v.discount = Number(args.discount);
      if (!Array.isArray(v.items) || !(v.items as unknown[]).length) throw new Error("Add at least one item (or give an estimate or recurring charge with lines).");

      if (str(args.clientId)) {
        const client = await mustGet(ctx.fs, `clients/${str(args.clientId)}`, "client");
        Object.assign(v, { clientId: client.id, clientIdLabel: client.name });
      }
      if (!v.clientId) throw new Error("Which client is this invoice for? Give clientId (find_clients), or convert the estimate's lead to a client first.");
      if (str(args.projectId)) {
        const project = await mustGet(ctx.fs, `projects/${str(args.projectId)}`, "project");
        Object.assign(v, { projectId: project.id, projectIdLabel: project.name });
      }

      const data = invoicesModule.beforeSave!(v, saveCtx(s)) as Data;
      const id = newId();
      const record = { ...data, ...stamp(ctx.actor) };
      const writes = [ctx.fs.create(`invoices/${id}`, record), ctx.fs.log(ctx.actor, { action: "create", module: "invoices", recordId: id, before: null, after: record })];

      // As invoicesModule.afterCreate: a billed recurring period moves the next billing date on (once per period)…
      if (recurring && recurring.nextDue === v.recurringPeriodStart) {
        const change = { nextDue: nextDueAfter(String(v.recurringPeriodStart), recurring.frequency), lastInvoiceId: id, lastInvoiceNumber: data.invoiceNumber ?? null, lastBilledOn: local().date, updatedAt: Date.now() };
        writes.push(ctx.fs.patch(`recurring/${recurring.id}`, change), ctx.fs.log(ctx.actor, { action: "update", module: "recurring", recordId: recurring.id, before: recurring, after: { ...recurring, ...change } }));
      }
      // …and an estimate's yearly / monthly lines become billing schedules from the date given.
      const scheduled: string[] = [];
      if (pending.length && str(args.recurringFirstDue)) {
        for (const g of pending) {
          if (!g.items.length) continue;
          const values = recurringModule.beforeSave!(
            {
              title: g.items.map((it) => it.name).join(", "),
              clientId: v.clientId ?? null,
              clientIdLabel: v.clientIdLabel ?? null,
              projectId: v.projectId ?? null,
              projectIdLabel: v.projectIdLabel ?? null,
              frequency: g.frequency,
              nextDue: str(args.recurringFirstDue),
              items: g.items,
              discount: g.discount || null,
              status: "active",
              estimateId: v.estimateId ?? null,
              estimateIdLabel: v.estimateIdLabel ?? null,
              fromInvoiceId: id,
              fromInvoiceNumber: data.invoiceNumber ?? null,
              notes: "",
            },
            saveCtx(s),
          ) as Data;
          const rid = newId();
          const rec = { ...values, ...stamp(ctx.actor) };
          writes.push(ctx.fs.create(`recurring/${rid}`, rec), ctx.fs.log(ctx.actor, { action: "create", module: "recurring", recordId: rid, before: null, after: rec }));
          scheduled.push(`${String(values.title)} (${g.frequency}, from ${str(args.recurringFirstDue)})`);
        }
      } else if (pending.length) {
        extra.push(`Not billed today and not scheduled: ${pending.flatMap((g) => g.items.map((it) => `${it.name} (${g.frequency})`)).join(", ")}. Give recurringFirstDue to add them to Recurring billing.`);
      }
      await ctx.fs.commit(writes);
      return { created: invoiceOut({ ...record, id }, ctx.origin), beforeGst: data.amount, gst: data.taxTotal, recurringScheduled: scheduled, notes: extra };
    },
  },
  {
    name: "record_payment",
    title: "Record a payment received",
    description:
      "Records money received against an invoice, as Finance > Payments > Add (direction: received) and updates the invoice's paid amount, balance and status (part paid / paid). The amount can't be more than the balance due. This is a money record: always confirm the amount, date and invoice with the person first.",
    inputSchema: {
      type: "object",
      properties: {
        invoiceId: { type: "string" },
        amount: { type: "number", exclusiveMinimum: 0 },
        date: DATE,
        mode: { type: "string", description: `Usual values: ${DEFAULT_LISTS.paymentModes.join(", ")}` },
        reference: { type: "string", description: "Transaction / UTR number" },
        notes: { type: "string" },
        fxRate: { type: "number", exclusiveMinimum: 0, description: "Foreign-currency invoices: rupees actually received for 1 unit. Defaults to the invoice's rate." },
      },
      required: ["invoiceId", "amount"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    run: async (args, ctx) => {
      const inv = await mustGet(ctx.fs, `invoices/${need(args, "invoiceId")}`, "invoice");
      if (inv.status === "cancelled") throw new Error("This invoice is cancelled.");
      const amount = round2(Number(args.amount));
      if (!(amount > 0)) throw new Error("The amount must be more than 0.");
      const existing = await ctx.fs.list("payments", { where: [["invoiceId", "==", inv.id]] });
      const paidBefore = round2(existing.reduce((t, p) => t + (Number(p.amount) || 0), 0));
      const total = Number(inv.total) || 0;
      const due = round2(total - paidBefore);
      if (amount > due + 0.009) throw new Error(due > 0 ? `That's more than the balance due of ${formatMoney(due, currencyOf(inv))} on ${String(inv.invoiceNumber)}. Check the amount.` : "This invoice is already fully paid.");
      const date = str(args.date) || local().date;
      const payment: Data = {
        direction: "received",
        invoiceId: inv.id,
        invoiceIdLabel: inv.invoiceNumber ?? null,
        billId: null,
        billIdLabel: null,
        against: `Invoice ${String(inv.invoiceNumber ?? "")}`,
        receiptNumber: docNumber("RCT"),
        date,
        amount,
        // In the invoice's currency.
        ...currencyArgs({ fxRate: args.fxRate }, inv),
        mode: str(args.mode) || "Bank transfer",
        ...pick(args, ["reference", "notes"]),
        ...stamp(ctx.actor),
      };
      // As recalcPaid: the invoice's paid amount, balance and status follow its payments.
      const paid = round2(paidBefore + amount);
      const balance = round2(total - paid);
      const status = balance <= 0 ? "paid" : "partial";
      const invPatch: Data = { amountPaid: paid, balance, status, ...(status === "paid" && !inv.paidDate ? { paidDate: date } : {}), updatedAt: Date.now() };
      const pid = newId();
      await ctx.fs.commit([
        ctx.fs.create(`payments/${pid}`, payment),
        ctx.fs.log(ctx.actor, { action: "create", module: "payments", recordId: pid, before: null, after: payment }),
        ctx.fs.patch(`invoices/${inv.id}`, invPatch),
      ]);
      return {
        recorded: { id: pid, receiptNumber: payment.receiptNumber, amount, currency: payment.currency, date, link: `${ctx.origin}/finance/payments/view?id=${pid}` },
        invoice: { number: inv.invoiceNumber, paid, balance, status, link: `${ctx.origin}/finance/invoices/view?id=${inv.id}` },
      };
    },
  },
  {
    name: "find_recurring_charges",
    title: "Find recurring charges",
    description: "Recurring billing (AMC, hosting, subscriptions) with the next billing date. dueWithinDays lists the active ones due within that many days (the dashboard reminds 14 days ahead). Raise the invoice with create_invoice and recurringId.",
    inputSchema: { type: "object", properties: { query: { type: "string" }, status: { type: "string", enum: ["active", "paused", "ended"] }, dueWithinDays: { type: "integer", minimum: 0, maximum: 365 } } },
    annotations: { readOnlyHint: true },
    run: async (args, ctx) => {
      const until = has(args, "dueWithinDays") ? addDays(local().date, Number(args.dueWithinDays)) : null;
      const found = (await ctx.fs.list("recurring", has(args, "status") ? { where: [["status", "==", str(args.status)]] } : {}))
        .filter((r) => matches(r, ["title", "clientIdLabel", "projectIdLabel"], str(args.query)))
        .filter((r) => !until || (r.status === "active" && String(r.nextDue) <= until))
        .sort((a, b) => String(a.nextDue).localeCompare(String(b.nextDue)));
      return {
        count: found.length,
        charges: found.slice(0, 50).map((r) => ({ id: r.id, title: r.title, client: r.clientIdLabel ?? null, frequency: r.frequency, eachTime: r.total ?? null, nextDue: r.nextDue, lastInvoice: r.lastInvoiceNumber ?? null, status: r.status })),
        link: `${ctx.origin}/finance/recurring`,
      };
    },
  },

  // ----- Expenses -----
  {
    name: "record_expense",
    title: "Record an expense",
    description: `Adds an expense or reimbursement claim, as Finance > Expenses > Add. It starts as pending until an admin approves it. Paid by is the person using Claude; admins can name another team member. Usual categories: ${DEFAULT_LISTS.expenseCategories.join(", ")}.`,
    inputSchema: {
      type: "object",
      properties: {
        date: DATE,
        category: { type: "string" },
        amount: { type: "number", exclusiveMinimum: 0 },
        description: { type: "string" },
        paymentMode: { type: "string", description: `Usual values: ${DEFAULT_LISTS.paymentModes.join(", ")}` },
        projectId: { type: "string" },
        paidBy: { type: "string", description: "Admins only: the team member who paid (name or email). Default: me" },
      },
      required: ["category", "amount", "description"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    run: async (args, ctx) => {
      const amount = round2(Number(args.amount));
      if (!(amount > 0)) throw new Error("The amount must be more than 0.");
      const data: Data = {
        date: str(args.date) || local().date,
        category: need(args, "category"),
        amount,
        description: need(args, "description"),
        paymentMode: str(args.paymentMode) || "UPI",
        paidBy: ctx.actor.uid,
        paidByLabel: ctx.actor.displayName,
        status: "pending",
      };
      if (str(args.paidBy)) {
        if (!actsAs(ctx.actor, "admin")) throw new Error("Only admins can record an expense someone else paid. Leave paidBy out to record your own.");
        const q = str(args.paidBy).toLowerCase();
        const people = (await ctx.fs.list("users", { where: [["active", "==", true]] })).filter(
          (u) => ["admin", "project_manager", "hr_manager", "sales", "staff"].includes(String(u.role)) && (String(u.displayName ?? "").toLowerCase().includes(q) || String(u.email ?? "").toLowerCase() === q),
        );
        if (people.length !== 1) throw new Error(people.length ? `More than one team member matches "${args.paidBy}": ${people.map((u) => u.displayName).join(", ")}.` : `No team member matches "${args.paidBy}".`);
        Object.assign(data, { paidBy: people[0].id, paidByLabel: people[0].displayName ?? people[0].email });
      }
      if (str(args.projectId)) {
        const project = await mustGet(ctx.fs, `projects/${str(args.projectId)}`, "project");
        Object.assign(data, { projectId: project.id, projectIdLabel: project.name });
      }
      const { id } = await createLogged(ctx, "expenses", data);
      return { created: { id, ...data }, link: `${ctx.origin}/finance/expenses` };
    },
  },
  {
    name: "find_expenses",
    title: "Find expenses",
    description: "Expenses and claims: admins see all, others their own. Filter by status (pending, approved, reimbursed, rejected), text, or a date range.",
    inputSchema: { type: "object", properties: { query: { type: "string" }, status: { type: "string", enum: ["pending", "approved", "reimbursed", "rejected"] }, from: DATE, to: DATE } },
    annotations: { readOnlyHint: true },
    run: async (args, ctx) => {
      const all = actsAs(ctx.actor, "admin", "investor", "viewer");
      const rows = await ctx.fs.list("expenses", all ? (has(args, "status") ? { where: [["status", "==", str(args.status)]] } : {}) : { where: [["userId", "==", ctx.actor.uid]] });
      const found = rows
        .filter((e) => (!has(args, "status") || e.status === args.status) && (!str(args.from) || String(e.date) >= str(args.from)) && (!str(args.to) || String(e.date) <= str(args.to)))
        .filter((e) => matches(e, ["description", "category", "userName", "paidByLabel", "projectIdLabel"], str(args.query)))
        .sort((a, b) => String(b.date).localeCompare(String(a.date)));
      return {
        count: found.length,
        total: round2(found.reduce((t, e) => t + (Number(e.amount) || 0), 0)),
        expenses: found.slice(0, 50).map((e) => ({ id: e.id, date: e.date, category: e.category, amount: e.amount, description: e.description, paidBy: e.paidByLabel ?? e.userName, status: e.status, project: e.projectIdLabel ?? null })),
      };
    },
  },
];
