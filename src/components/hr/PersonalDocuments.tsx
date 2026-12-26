"use client";

import { CheckCircle2, FileText, Paperclip, Trash2, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { useProfile } from "@/components/auth/AuthProvider";
import { friendlyError } from "@/components/resource/RecordEditor";
import { Button } from "@/components/ui/Button";
import { useRecordsWhere } from "@/hooks/useCollection";
import { cn } from "@/lib/cn";
import { deleteFile, openFile, saveFile, type StoredFile } from "@/lib/files";
import { formatDate } from "@/lib/format";
import { DOC_SLOTS, slotKind, type DocSlot } from "@/lib/personalDocs";
import type { BaseRecord } from "@/types";

type Owner = { ownerType: "candidate" | "employee"; ownerId: string };
type F = BaseRecord & StoredFile;

/**
 * Joining documents, one slot each. `owner` is the page's own record (new uploads go there); `linked` is the matching
 * candidate or employee record, whose files are shown too, so a certificate uploaded during hiring appears on the
 * employee page and the other way round.
 */
export function PersonalDocuments({ owner, linked, canEdit }: { owner: Owner; linked?: Owner | null; canEdit: boolean }) {
  const own = useRecordsWhere<F>("files", "ownerId", owner.ownerId);
  const other = useRecordsWhere<F>("files", "ownerId", linked?.ownerId ?? null);
  const all = [
    ...own.data.filter((f) => f.ownerType === owner.ownerType),
    ...(linked ? other.data.filter((f) => f.ownerType === linked.ownerType) : []),
  ];
  const bySlot = (s: DocSlot) => all.filter((f) => f.kind === slotKind(s)).sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
  // Certificates uploaded before the slots existed (hiring's single "Certificates" box).
  const earlier = all.filter((f) => f.kind === "certificate");
  const done = DOC_SLOTS.filter((s) => bySlot(s).length > 0).length;

  if (own.loading) return <p className="text-sm text-muted">Loading…</p>;

  return (
    <div>
      <p className="mb-4 text-sm text-muted">
        {done} of {DOC_SLOTS.length} uploaded. Photos or PDFs up to 0.7 MB each; photos are shrunk automatically.
        {linked ? ` Files uploaded on the ${linked.ownerType === "candidate" ? "hiring" : "employee"} page show here too.` : ""}
      </p>
      <div className="space-y-5">
        <ol className="divide-y divide-line rounded-lg border border-line">
          {DOC_SLOTS.map((s, i) => (
            <Slot key={s.key} n={i + 1} slot={s} files={bySlot(s)} owner={owner} canEdit={canEdit} />
          ))}
        </ol>
        {earlier.length > 0 && (
          <section>
            <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-subtle">Earlier uploads</h4>
            <ul className="divide-y divide-line rounded-lg border border-line">
              {earlier.map((f) => (
                <li key={f.id} className="px-3 py-2">
                  <FileRow f={f} canEdit={canEdit} />
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}

function Slot({ n, slot, files, owner, canEdit }: { n: number; slot: DocSlot; files: F[]; owner: Owner; canEdit: boolean }) {
  const profile = useProfile();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const upload = async (list: FileList | null) => {
    if (!list?.length) return;
    setBusy(true);
    setError(null);
    try {
      for (const f of Array.from(list)) await saveFile({ ...owner, kind: slotKind(slot) }, f, profile);
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <li className="px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn("flex min-w-0 flex-1 items-center gap-2 text-sm font-medium", files.length ? "text-foreground" : "text-muted")}>
          {files.length ? <CheckCircle2 className="size-4 shrink-0 text-emerald-600" aria-label="Uploaded" /> : <span className="size-4 shrink-0 rounded-full border border-line" aria-hidden />}
          <span className="w-5 shrink-0 text-right text-xs tabular-nums text-subtle">{n}.</span>
          {slot.label}
        </span>
        {canEdit && (
          <>
            <input ref={input} type="file" accept="image/*,application/pdf" multiple className="hidden" onChange={(e) => void upload(e.target.files)} aria-label={`Upload ${slot.label}`} />
            <Button size="sm" variant="ghost" onClick={() => input.current?.click()} disabled={busy}>
              {busy ? <Upload className="size-3.5 animate-pulse" /> : <Paperclip className="size-3.5" />} {busy ? "Uploading…" : files.length ? "Add page" : "Upload"}
            </Button>
          </>
        )}
      </div>
      {files.length > 0 && (
        <ul className="mt-1 space-y-1 pl-6">
          {files.map((f) => (
            <li key={f.id}>
              <FileRow f={f} canEdit={canEdit} />
            </li>
          ))}
        </ul>
      )}
      {error && <p className="mt-2 rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">{error}</p>}
    </li>
  );
}

function FileRow({ f, canEdit }: { f: F; canEdit: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const remove = async () => {
    if (!window.confirm(`Delete ${f.name}?`)) return;
    try {
      await deleteFile(f.id);
    } catch (e) {
      setError(friendlyError(e));
    }
  };
  return (
    <div className="flex items-center gap-2 text-sm">
      <FileText className="size-3.5 shrink-0 text-subtle" aria-hidden />
      <button type="button" onClick={() => void openFile(f)} className="min-w-0 flex-1 truncate text-left text-foreground hover:text-accent hover:underline">
        {f.name}
      </button>
      <span className="hidden text-xs text-subtle sm:inline">
        {(f.size / 1000).toFixed(0)} KB · {formatDate(f.createdAt)}
      </span>
      {canEdit && (
        <button type="button" onClick={() => void remove()} className="rounded p-1 text-subtle hover:text-red-600" aria-label={`Delete ${f.name}`}>
          <Trash2 className="size-3.5" />
        </button>
      )}
      {error && <span className="text-xs text-red-600">{error}</span>}
    </div>
  );
}
