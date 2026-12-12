import { KINDS, type DocKind } from "@/lib/salesDocs";
import { newId, stamp, type Data } from "./firestore";
import { DATE, decodeFile, downloadUrl, has, ifAllowed, local, mustGet, need, str, uploadToStorage, when, type Tool } from "./toolkit";

/**
 * Lead to client, and the sales documents of a lead, client or project (proposals, NDAs, agreements, quick
 * estimates and invoices), as the lead, client and project pages list them.
 */

const DOC_KINDS = Object.keys(KINDS) as DocKind[];

export const CRM_TOOLS: Tool[] = [
  {
    name: "convert_lead_to_client",
    title: "Convert a lead to a client",
    description:
      "Same as Convert to client on a lead: creates the client from the lead's details, marks the lead won and links it, and the lead's documents (proposal, NDA…) now belong to the client too. Not for lost leads or leads already converted. Check find_clients first that the company isn't a client already.",
    inputSchema: {
      type: "object",
      properties: {
        leadId: { type: "string" },
        clientName: { type: "string", description: "Company name for the client. Default: the lead's company, or the contact's name" },
        gstin: { type: "string" },
        city: { type: "string" },
        industry: { type: "string" },
      },
      required: ["leadId"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    run: async (args, ctx) => {
      const leadId = need(args, "leadId");
      const lead = await mustGet(ctx.fs, `leads/${leadId}`, "lead");
      if (lead.clientId) throw new Error(`This lead is already a client (${String(lead.clientIdLabel ?? lead.clientId)}).`);
      if (lead.stage === "lost") throw new Error("This lead is marked lost. Change its stage first if it's back on.");
      const label = str(args.clientName) || str(lead.company) || str(lead.name);
      const clientId = newId();
      const client: Data = {
        name: label,
        contactPerson: lead.name ?? null,
        email: lead.email ?? null,
        phone: lead.phone ?? null,
        address: lead.address ?? null,
        status: "active",
        country: "India",
        notes: lead.notes ?? null,
        fromLeadId: leadId,
        ...(str(args.gstin) ? { gstin: str(args.gstin) } : {}),
        ...(str(args.city) ? { city: str(args.city) } : {}),
        ...(str(args.industry) ? { industry: str(args.industry) } : {}),
        ...stamp(ctx.actor),
      };
      const leadPatch = { stage: "won", clientId, clientIdLabel: label, updatedAt: Date.now() };
      // As moveLeadDocsToClient: the lead's documents that have no client yet get this one.
      const docs = (await ifAllowed(() => ctx.fs.list("documents", { where: [["leadId", "==", leadId]] }))) ?? [];
      const moving = docs.filter((d) => !d.clientId);
      await ctx.fs.commit([
        ctx.fs.create(`clients/${clientId}`, client),
        ctx.fs.log(ctx.actor, { action: "create", module: "clients", recordId: clientId, before: null, after: client }),
        ctx.fs.patch(`leads/${leadId}`, leadPatch),
        ctx.fs.log(ctx.actor, { action: "update", module: "leads", recordId: leadId, before: lead, after: { ...lead, ...leadPatch } }),
        ...moving.map((d) => ctx.fs.patch(`documents/${d.id}`, { clientId, clientIdLabel: label, updatedAt: Date.now() })),
      ]);
      return {
        client: { id: clientId, name: label, link: `${ctx.origin}/crm/clients/view?id=${clientId}` },
        lead: { id: leadId, stage: "won" },
        documentsMoved: moving.length,
      };
    },
  },

  {
    name: "find_documents",
    title: "Find documents of a lead, client or project",
    description: `Lists the sales documents linked to a lead, a client or a project, as their Documents tab shows them: proposals / SOW, NDAs, questionnaires, agreements, plus quick estimates and invoices. Kinds: ${DOC_KINDS.join(", ")}. Statuses: draft, sent, signed (accepted / signed), superseded (replaced by a revision).`,
    inputSchema: {
      type: "object",
      properties: { leadId: { type: "string" }, clientId: { type: "string" }, projectId: { type: "string" }, kind: { type: "string", enum: DOC_KINDS } },
    },
    annotations: { readOnlyHint: true },
    run: async (args, ctx) => {
      const keys = (["leadId", "clientId", "projectId"] as const).filter((k) => str(args[k]));
      if (keys.length !== 1) throw new Error("Give exactly one of leadId, clientId or projectId.");
      const key = keys[0];
      const id = str(args[key]);
      const docs = ((await ifAllowed(() => ctx.fs.list("documents", { where: [[key, "==", id]] }))) ?? [])
        .filter((d) => !d.template && (!has(args, "kind") || d.kind === args.kind))
        .sort((a, b) => Number(b.createdAt ?? 0) - Number(a.createdAt ?? 0))
        .map((d) => ({
          id: d.id,
          kind: d.kind,
          type: KINDS[d.kind as DocKind]?.label ?? d.kind,
          number: d.number ?? null,
          title: d.title ?? null,
          version: d.version ?? null,
          status: d.status ?? "draft",
          signedBy: d.signedBy ?? null,
          signedOn: d.signedOn ?? null,
          createdAt: when(d.createdAt),
          link: `${ctx.origin}/crm/documents/view?id=${d.id}`,
        }));
      // Quick estimates belong to a lead; invoices to a client or project.
      const estimates =
        key === "leadId" && !has(args, "kind")
          ? ((await ifAllowed(() => ctx.fs.list("estimates", { where: [["leadId", "==", id]] }))) ?? []).map((e) => ({
              id: e.id,
              number: e.estimateNumber,
              title: e.title ?? null,
              date: e.issueDate ?? null,
              total: e.total ?? null,
              status: e.status,
              link: `${ctx.origin}/crm/estimates/view?id=${e.id}`,
            }))
          : [];
      const invoices =
        key !== "leadId" && !has(args, "kind")
          ? ((await ifAllowed(() => ctx.fs.list("invoices", { where: [[key, "==", id]] }))) ?? []).map((i) => ({
              id: i.id,
              number: i.invoiceNumber,
              date: i.issueDate ?? null,
              total: i.total ?? null,
              balance: i.balance ?? null,
              status: i.status,
              link: `${ctx.origin}/finance/invoices/view?id=${i.id}`,
            }))
          : [];
      return { documents: docs, quickEstimates: estimates, invoices };
    },
  },

  {
    name: "mark_document_accepted",
    title: "Mark a proposal accepted or a document signed",
    description:
      "Records that the client accepted a proposal / SOW or signed an NDA or agreement, as Mark accepted / Mark signed on the document: who signed, their designation and the date. Optionally attach the signed scan (PDF or image, up to 5 MB, base64). Get the document id from find_documents.",
    inputSchema: {
      type: "object",
      properties: {
        documentId: { type: "string" },
        signedBy: { type: "string", description: "Name of the person who accepted or signed for the client" },
        signedTitle: { type: "string", description: "Their designation, e.g. Managing Director" },
        signedOn: DATE,
        fileName: { type: "string", description: "Signed copy file name, e.g. signed-sow.pdf" },
        contentBase64: { type: "string", description: "Signed copy contents (PDF or image)" },
        mimeType: { type: "string", description: "application/pdf, image/jpeg or image/png" },
      },
      required: ["documentId", "signedBy"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    run: async (args, ctx) => {
      const id = need(args, "documentId");
      const before = await mustGet(ctx.fs, `documents/${id}`, "document");
      const kind = before.kind as DocKind;
      if (!KINDS[kind]?.signed) throw new Error("This kind of document isn't accepted or signed by the client.");
      if (before.status === "superseded") throw new Error("This document was replaced by a newer revision. Mark the latest revision instead.");
      const patch: Data = { status: "signed", signedBy: need(args, "signedBy"), signedTitle: str(args.signedTitle) || null, signedOn: str(args.signedOn) || local().date };
      if (str(args.contentBase64)) {
        const file = decodeFile(args, 5 * 1024 * 1024, "signed copy");
        if (!/^(application\/pdf|image\/)/.test(file.mime)) throw new Error("The signed copy must be a PDF or an image. Give mimeType.");
        const path = `documents/${id}/signed/${Date.now()}-${file.fileName.replace(/[^\w.\-]+/g, "_").slice(-80)}`;
        const token = await uploadToStorage(ctx, path, file.bytes, file.mime);
        const saved = { name: file.original, url: downloadUrl(path, token), path, contentType: file.mime, uploadedAt: Date.now(), uploadedBy: ctx.actor.displayName };
        patch.signedFiles = [...(Array.isArray(before.signedFiles) ? before.signedFiles : []), saved];
      }
      const change = { ...patch, updatedAt: Date.now() };
      await ctx.fs.commit([
        ctx.fs.patch(`documents/${id}`, change),
        ctx.fs.log(ctx.actor, { action: "update", module: "documents", recordId: id, before, after: { ...before, ...change } }),
      ]);
      return { updated: id, status: `${KINDS[kind].signed} by ${patch.signedBy} on ${patch.signedOn}`, signedCopyAttached: Boolean(patch.signedFiles), link: `${ctx.origin}/crm/documents/view?id=${id}` };
    },
  },
];
