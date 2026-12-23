"use client";

import { Check, Copy, Download, FileJson, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useProfile } from "@/components/auth/AuthProvider";
import { friendlyError } from "@/components/resource/RecordEditor";
import { useSettings } from "@/components/settings/SettingsProvider";
import { Button } from "@/components/ui/Button";
import { inputClasses } from "@/components/ui/fieldStyles";
import { Modal } from "@/components/ui/Modal";
import { cn } from "@/lib/cn";
import { formatCurrency } from "@/lib/format";
import { aiPrompt, exampleProposal, importAsRevision, importProposal, parseProposalJson } from "@/lib/proposalJson";
import { blockTotal, proposalTotal, type DealContext, type SalesDoc } from "@/lib/salesDocs";

/**
 * Proposal / SOW from JSON: copy the prompt into an AI tool with the requirement, paste (or upload) the JSON it
 * returns, and the ERP saves it as a normal draft proposal for this lead, client or project.
 */
export function ProposalImportDialog({ ctx, revise, onClose }: { ctx?: DealContext; revise?: SalesDoc; onClose: () => void }) {
  const profile = useProfile();
  const settings = useSettings();
  const router = useRouter();
  const [text, setText] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { parsed, problem } = check(text);
  const f = parsed?.fields;
  const total = f ? proposalTotal({ pricing: f.pricing, costBlocks: f.costBlocks, totalPrice: f.totalPrice, items: [], discountOnce: null, discountType: f.discountType, discountValue: f.discountValue }) : null;

  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(aiPrompt(settings.business.name));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Couldn't copy. Download the example instead and share it with the AI tool.");
    }
  };

  const download = () => {
    const blob = new Blob([JSON.stringify(exampleProposal(), null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "proposal-example.json";
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) return setError(`${file.name} is larger than 2 MB.`);
    setError(null);
    setText(await file.text());
  };

  const create = async () => {
    if (!parsed) return;
    setBusy(true);
    setError(null);
    try {
      const id = revise ? await importAsRevision(parsed, revise, profile) : await importProposal(parsed, ctx!, profile);
      router.push(`/crm/documents/view?id=${id}`);
    } catch (e) {
      setError(friendlyError(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={revise ? `New revision of ${revise.number} from JSON` : "Proposal / SOW from JSON"}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={() => void create()} disabled={!parsed || busy}>
            <FileJson className="size-4" /> {busy ? "Creating…" : revise ? `Create Rev. ${(revise.version ?? 1) + 1}` : "Create proposal"}
          </Button>
        </>
      }
    >
      <ol className="space-y-5 text-sm text-body">
        <li>
          <p className="font-medium text-foreground">1. Ask an AI tool to write it</p>
          <p className="mt-1 text-muted">
            Copy the prompt, paste it into ChatGPT, Claude, Gemini or similar, and add the requirement (notes, the client&apos;s brief, a questionnaire). It replies with the
            whole proposal as JSON in the ERP&apos;s format.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={() => void copyPrompt()}>
              {copied ? <Check className="size-4" /> : <Copy className="size-4" />} {copied ? "Copied" : "Copy AI prompt"}
            </Button>
            <Button size="sm" variant="ghost" onClick={download}>
              <Download className="size-4" /> Example JSON
            </Button>
          </div>
        </li>
        <li>
          <p className="font-medium text-foreground">2. Paste or upload the JSON it gives back</p>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={8}
            spellCheck={false}
            placeholder='{ "format": "fyntric-proposal", "version": 1, "title": "…", … }'
            className={cn(inputClasses, "mt-2 font-mono text-xs")}
            aria-label="Proposal JSON"
          />
          <label className="mt-2 inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-accent hover:underline">
            <Upload className="size-4" /> Upload a .json file
            <input type="file" accept="application/json,.json,.txt" className="sr-only" onChange={(e) => void readFile(e.target.files?.[0])} />
          </label>
        </li>
        {(problem || f) && (
          <li>
            <p className="font-medium text-foreground">3. Check and create</p>
            {problem ? (
              <p className="mt-2 rounded-lg bg-red-500/10 px-3 py-2 text-red-700 dark:text-red-300">{problem}</p>
            ) : (
              f && (
                <div className="mt-2 rounded-lg border border-line p-3">
                  <p className="font-medium text-foreground">{f.title}</p>
                  <p className="text-muted">{f.subtitle}</p>
                  <p className="mt-2 text-muted">
                    {f.sections?.length} sections ·{" "}
                    {f.pricing === "hourly"
                      ? f.costBlocks!.map((b) => `${b.title}: ${formatCurrency(blockTotal(b))}`).join(" · ")
                      : "Fixed price"}
                    {total !== null ? ` · Total ${formatCurrency(total)}` : ""}
                  </p>
                  {parsed!.notes.length > 0 && (
                    <ul className="mt-2 list-disc space-y-0.5 pl-5 text-amber-800 dark:text-amber-200">
                      {parsed!.notes.map((n) => <li key={n}>{n}</li>)}
                    </ul>
                  )}
                  <p className="mt-2 text-xs text-subtle">
                    {revise
                      ? `It's saved as Rev. ${(revise.version ?? 1) + 1} of ${revise.number}, a draft, and Rev. ${revise.version ?? 1} is marked replaced. You can edit everything afterwards, like any proposal.`
                      : `It's saved as a draft for ${ctx?.party.name || "this client"}. You can edit everything afterwards, like any proposal.`}
                  </p>
                </div>
              )
            )}
          </li>
        )}
      </ol>
      {error && <p className="mt-4 rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">{error}</p>}
    </Modal>
  );
}

function check(text: string): { parsed: ReturnType<typeof parseProposalJson> | null; problem: string | null } {
  if (!text.trim()) return { parsed: null, problem: null };
  try {
    return { parsed: parseProposalJson(text), problem: null };
  } catch (e) {
    return { parsed: null, problem: e instanceof Error ? e.message : String(e) };
  }
}
