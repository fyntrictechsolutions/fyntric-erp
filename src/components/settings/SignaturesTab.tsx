"use client";

import { ArrowDown, ArrowUp, Pencil, PenLine, Plus, Trash2, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { SignatureBlock, useSignatures } from "@/components/common/Signature";
import { useSettings } from "@/components/settings/SettingsProvider";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { inputClasses, labelClasses } from "@/components/ui/fieldStyles";
import { Modal } from "@/components/ui/Modal";
import { prepareSignature, removeSignature, saveSignature, toSignatory, type SignatureTemplate } from "@/lib/signatures";

type Draft = { id?: string; name: string; designation: string; image: string; order?: number; createdAt?: number };

/** Settings → Signatures: the people who sign documents on behalf of the company. */
export function SignaturesTab() {
  const { list, loading } = useSignatures();
  const business = useSettings().business;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);

  const move = async (i: number, by: number) => {
    const a = list[i];
    const b = list[i + by];
    if (!a || !b) return;
    setError(null);
    try {
      await Promise.all([saveSignature({ ...a, order: i + by }), saveSignature({ ...b, order: i })]);
    } catch {
      setError("Couldn't reorder. Try again.");
    }
  };

  const remove = async (t: SignatureTemplate) => {
    if (!window.confirm(`Remove the signature of ${t.name}? Documents already signed with it keep their copy.`)) return;
    try {
      await removeSignature(t.id);
    } catch {
      setError("Couldn't remove it. Try again.");
    }
  };

  return (
    <div className="space-y-6">
      <Card className="p-5 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="max-w-2xl">
            <h2 className="font-display text-base font-semibold text-foreground">Signatures</h2>
            <p className="mt-1 text-sm text-muted">
              People who sign documents on behalf of {business.name || "the company"}, such as the partners and the sales manager. On proposals, agreements, NDAs, quick estimates, invoices, receipts, offer letters and payslips, pick one under
              &quot;Signed by&quot; and the document shows their signature, name and designation, ready to download as a PDF and send. The client signs their part by hand.
            </p>
            <p className="mt-2 text-xs text-muted">
              Use a PNG of the signature on a transparent background. A photo or scan on white paper also works: the white is made transparent and the margins are trimmed.
            </p>
          </div>
          <Button onClick={() => setDraft({ name: "", designation: "", image: "", order: list.length })} className="shrink-0">
            <Plus className="size-4" /> Add signature
          </Button>
        </div>
        {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
      </Card>

      {loading ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : list.length === 0 ? (
        <Card className="p-8 text-center">
          <PenLine className="mx-auto size-8 text-subtle" aria-hidden />
          <p className="mt-2 text-sm font-medium text-foreground">No signatures yet</p>
          <p className="text-sm text-muted">Add the first one to sign documents automatically.</p>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {list.map((t, i) => (
            <Card key={t.id} className="flex flex-col p-4">
              <div className="rounded-lg bg-white p-4 ring-1 ring-slate-200">
                <SignatureBlock signatory={toSignatory(t)} company={business.name} align="left" className="w-full" />
              </div>
              <div className="mt-3 flex items-center justify-between gap-2">
                <div className="flex gap-1">
                  <button type="button" disabled={i === 0} onClick={() => void move(i, -1)} className="rounded p-1.5 text-subtle hover:text-foreground disabled:opacity-30" aria-label={`Move ${t.name} up`}>
                    <ArrowUp className="size-4" />
                  </button>
                  <button type="button" disabled={i === list.length - 1} onClick={() => void move(i, 1)} className="rounded p-1.5 text-subtle hover:text-foreground disabled:opacity-30" aria-label={`Move ${t.name} down`}>
                    <ArrowDown className="size-4" />
                  </button>
                </div>
                <div className="flex gap-1">
                  <Button size="sm" variant="secondary" onClick={() => setDraft({ ...t })}>
                    <Pencil className="size-4" /> Edit
                  </Button>
                  <button type="button" onClick={() => void remove(t)} className="rounded p-1.5 text-subtle hover:text-red-600" aria-label={`Remove ${t.name}`}>
                    <Trash2 className="size-4" />
                  </button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      {draft && <SignatureEditor draft={draft} company={business.name} onClose={() => setDraft(null)} />}
    </div>
  );
}

function SignatureEditor({ draft, company, onClose }: { draft: Draft; company: string; onClose: () => void }) {
  const [values, setValues] = useState(draft);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const save = async () => {
    if (!values.name.trim()) return setError("Enter the person's name.");
    if (!values.image) return setError("Upload the signature picture.");
    setBusy(true);
    setError(null);
    try {
      await saveSignature(values);
      onClose();
    } catch {
      setError("Couldn't save. Try again.");
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title={draft.id ? "Edit signature" : "Add signature"}
      onClose={onClose}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div>
          <label htmlFor="sig-name" className={labelClasses}>Name</label>
          <input id="sig-name" className={inputClasses} value={values.name} onChange={(e) => setValues({ ...values, name: e.target.value.slice(0, 80) })} placeholder="e.g. Midhun Vijay" autoFocus />
        </div>
        <div>
          <label htmlFor="sig-desig" className={labelClasses}>Designation</label>
          <input id="sig-desig" className={inputClasses} value={values.designation} onChange={(e) => setValues({ ...values, designation: e.target.value.slice(0, 80) })} placeholder="e.g. Chief Executive Officer" />
        </div>
        <div>
          <p className={labelClasses}>Signature picture</p>
          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm" variant="secondary" onClick={() => input.current?.click()}>
              <Upload className="size-4" /> {values.image ? "Change picture" : "Upload PNG"}
            </Button>
            <span className="text-xs text-muted">PNG with a transparent background works best.</span>
          </div>
          <input
            ref={input}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              setError(null);
              try {
                setValues((v) => ({ ...v, image: "" }));
                const image = await prepareSignature(file);
                setValues((v) => ({ ...v, image }));
              } catch (err) {
                setError(err instanceof Error ? err.message : String(err));
              }
            }}
          />
        </div>
        <div>
          <p className={labelClasses}>How it looks on documents</p>
          <div className="rounded-lg bg-white p-5 ring-1 ring-slate-200">
            <SignatureBlock signatory={values.name ? { id: "", name: values.name, designation: values.designation, image: values.image } : null} company={company} />
          </div>
        </div>
        {error && (
          <p className="text-sm text-red-600" role="alert">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
