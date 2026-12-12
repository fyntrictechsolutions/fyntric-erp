import { CANDIDATE_STAGES } from "@/config/modules/hiring";
import { newId, type Data } from "./firestore";
import { decodeFile, has, matches, mustGet, need, newest, str, when, type Tool } from "./toolkit";

/**
 * Hiring (HR and admins): find candidates, and save the signed offer letter on the candidate's page, in the same
 * place as the "Signed offer letter" upload there (Firestore `files`, ownerType "candidate", kind "signedOffer").
 */

const STAGES = CANDIDATE_STAGES.map((o) => o.value);
/** As MAX_FILE_BYTES in src/lib/files.ts: each file is kept inside one Firestore document. */
const MAX_FILE_BYTES = 700_000;

export const PEOPLE_TOOLS: Tool[] = [
  {
    name: "find_candidates",
    title: "Find job candidates",
    description: `Searches Hiring by name, email, phone or the role applied for. HR and admins only. Stages: ${STAGES.join(", ")} (offered = offer sent, hired = joined).`,
    inputSchema: { type: "object", properties: { query: { type: "string" }, stage: { type: "string", enum: STAGES } } },
    annotations: { readOnlyHint: true },
    run: async (args, ctx) => {
      const found = (await ctx.fs.list("candidates", has(args, "stage") ? { where: [["stage", "==", str(args.stage)]] } : {}))
        .filter((c) => matches(c, ["fullName", "email", "phone", "designation", "source"], str(args.query)))
        .sort(newest);
      return {
        count: found.length,
        candidates: found.slice(0, 30).map((c) => {
          const offer = (c.offerLetter ?? null) as Data | null;
          return {
            id: c.id,
            name: c.fullName,
            email: c.email ?? null,
            appliedFor: c.designation ?? null,
            stage: c.stage,
            offer: offer ? { designation: offer.designation ?? null, joiningDate: offer.joiningDate ?? null, sentAt: when(offer.sentAt) } : null,
            link: `${ctx.origin}/hr/hiring/view?id=${c.id}`,
          };
        }),
      };
    },
  },
  {
    name: "upload_signed_offer_letter",
    title: "Upload a signed offer letter",
    description:
      "Saves the candidate's signed offer letter (scan or photo; PDF, JPG or PNG up to 0.7 MB, base64) under Signed offer letter on their Hiring page. HR and admins only. Get the candidate id from find_candidates. Larger scans: shrink them first, or upload in the app.",
    inputSchema: {
      type: "object",
      properties: {
        candidateId: { type: "string" },
        fileName: { type: "string", description: "e.g. offer-letter-signed.pdf" },
        contentBase64: { type: "string" },
        mimeType: { type: "string", description: "application/pdf, image/jpeg or image/png" },
      },
      required: ["candidateId", "fileName", "contentBase64"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    run: async (args, ctx) => {
      const candidate = await mustGet(ctx.fs, `candidates/${need(args, "candidateId")}`, "candidate");
      const file = decodeFile(args, MAX_FILE_BYTES, "signed offer letter");
      const mime = file.mime === "application/octet-stream" && /\.pdf$/i.test(file.original) ? "application/pdf" : file.mime;
      if (!/^(application\/pdf|image\/(jpeg|png|webp))$/.test(mime)) throw new Error("Upload a PDF or an image (JPG or PNG), and give its mimeType.");
      const already = (await ctx.fs.list("files", { where: [["ownerId", "==", candidate.id]] })).filter((f) => f.ownerType === "candidate" && f.kind === "signedOffer");
      const now = Date.now();
      const record: Data = {
        ownerType: "candidate",
        ownerId: candidate.id,
        kind: "signedOffer",
        name: file.original,
        data: `data:${mime};base64,${file.bytes.toString("base64")}`,
        type: mime,
        size: file.bytes.length,
        userId: ctx.actor.uid,
        userName: ctx.actor.displayName,
        createdBy: ctx.actor.uid,
        createdAt: now,
        updatedAt: now,
      };
      const id = newId();
      // The log keeps the file's name, not its contents.
      const logged = { ...record, data: `(${file.bytes.length} bytes)`, name: `${String(candidate.fullName)}: ${file.original}` };
      await ctx.fs.commit([ctx.fs.create(`files/${id}`, record), ctx.fs.log(ctx.actor, { action: "create", module: "files", recordId: id, before: null, after: logged })]);
      return {
        uploaded: file.original,
        candidate: candidate.fullName,
        size: file.bytes.length,
        note: already.length ? `There ${already.length === 1 ? "was already one signed copy" : `were already ${already.length} signed copies`} on this page; remove the old one in the app if it's not needed.` : null,
        link: `${ctx.origin}/hr/hiring/view?id=${candidate.id}`,
      };
    },
  },
];
