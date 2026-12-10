"use client";

import { collection } from "firebase/firestore";
import { PenLine } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { useProfile } from "@/components/auth/AuthProvider";
import { hasRole, type Role } from "@/config/roles";
import { useLiveQuery } from "@/hooks/useCollection";
import { cn } from "@/lib/cn";
import { db } from "@/lib/firebase";
import { SIGNATURES, signatoryOf, toSignatory, type Signatory, type SignatureTemplate } from "@/lib/signatures";
import type { BaseRecord } from "@/types";

/** Roles that pick a signature on documents (and so may read the saved signatures). Mirrors firestore.rules. */
export const SIGNING_ROLES: Role[] = ["admin", "project_manager", "hr_manager", "sales"];

/** The saved signatures, in the order set in Settings. */
export function useSignatures() {
  const profile = useProfile();
  const allowed = hasRole(profile, ...SIGNING_ROLES);
  const { data, loading } = useLiveQuery<SignatureTemplate & BaseRecord>(() => (allowed ? collection(db(), SIGNATURES) : null), `signatures:${allowed}`);
  const list = useMemo(() => [...data].sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name)) as SignatureTemplate[], [data]);
  return { list, loading };
}

/**
 * "Signed by" dropdown for a document. Picking a saved signature fills in the name, designation and
 * signature image on the document; "Sign by hand" leaves the usual blank line.
 */
export function SignatoryPicker({
  value,
  onChange,
  disabled,
  className,
  compact,
}: {
  value: unknown;
  onChange: (s: Signatory | null) => void | Promise<void>;
  disabled?: boolean;
  className?: string;
  compact?: boolean;
}) {
  const profile = useProfile();
  const { list, loading } = useSignatures();
  const current = signatoryOf(value);
  const known = current ? list.find((t) => t.id === current.id) : undefined;
  // The document's copy differs from the saved signature (changed in Settings since): offer to refresh it.
  const outdated = Boolean(current && known && (known.name !== current.name || known.designation !== current.designation || known.image !== current.image));
  const id = "signed-by";
  return (
    <div className={cn("flex flex-wrap items-center gap-2 text-sm", className)}>
      <label htmlFor={id} className="inline-flex items-center gap-1.5 font-medium text-foreground">
        <PenLine className="size-4 text-muted" aria-hidden /> {compact ? "Signed by" : "Signed on behalf of the company by"}
      </label>
      <select
        id={id}
        value={current?.id || (current ? "__copy" : "")}
        disabled={disabled || loading}
        onChange={(e) => {
          const v = e.target.value;
          if (v === "__copy") return;
          const t = list.find((x) => x.id === v);
          void onChange(t ? toSignatory(t) : null);
        }}
        className="h-9 max-w-full rounded-lg border border-line bg-surface px-2 text-sm text-foreground disabled:opacity-60"
      >
        <option value="">No signature (sign by hand)</option>
        {current && !known && (
          <option value={current.id || "__copy"}>
            {current.name}
            {current.designation ? `, ${current.designation}` : ""} (as saved)
          </option>
        )}
        {list.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
            {t.designation ? `, ${t.designation}` : ""}
          </option>
        ))}
      </select>
      {outdated && known && !disabled && (
        <button type="button" onClick={() => void onChange(toSignatory(known))} className="text-xs font-medium text-accent hover:underline">
          Use the updated signature
        </button>
      )}
      {!loading && list.length === 0 && (
        <span className="text-xs text-muted">
          No signatures saved yet.{" "}
          {profile.role === "admin" ? (
            <Link href="/settings?tab=signatures" className="font-medium text-accent hover:underline">
              Add one in Settings
            </Link>
          ) : (
            "An admin adds them in Settings."
          )}
        </span>
      )}
    </div>
  );
}

/**
 * The company's signature block on a printed document: the signature image above the line, then the
 * name and designation. Without a chosen signature it's a blank line to sign by hand.
 */
export function SignatureBlock({
  signatory,
  company,
  align = "right",
  heading,
  showDate,
  className,
}: {
  signatory: unknown;
  company?: string;
  align?: "left" | "right";
  heading?: string | null;
  showDate?: boolean;
  className?: string;
}) {
  const s = signatoryOf(signatory);
  return (
    <div className={cn("print-keep text-sm", align === "right" ? "ml-auto text-center" : "text-left", "w-60", className)}>
      {heading !== null && <p className="text-slate-600">{heading ?? (company ? `For ${company}` : "Authorised signatory")}</p>}
      <div className={cn("flex h-16 items-end", align === "right" ? "justify-center" : "justify-start")}>
        {s?.image && (
          // A small data URL saved with the document.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={s.image} alt={`Signature of ${s.name}`} className="max-h-16 max-w-full object-contain" />
        )}
      </div>
      <div className="border-t border-slate-300 pt-1">
        {s ? (
          <>
            <p className="font-medium text-slate-900">{s.name}</p>
            {s.designation && <p className="text-xs text-slate-600">{s.designation}</p>}
          </>
        ) : (
          <p className="text-xs text-slate-500">Authorised signatory</p>
        )}
        {showDate && <p className="mt-3 text-xs text-slate-500">Date: ____________</p>}
      </div>
    </div>
  );
}

/** The "Signed by" bar above a printable record (invoice, receipt, quick estimate, payslip). Saves the choice on the record. */
export function SignatoryBar({ value, canEdit, save, className }: { value: unknown; canEdit: boolean; save: (s: Signatory | null) => Promise<unknown>; className?: string }) {
  const profile = useProfile();
  const [error, setError] = useState<string | null>(null);
  if (!hasRole(profile, ...SIGNING_ROLES)) return null;
  return (
    <div className={cn("mb-4 rounded-xl border border-line bg-surface px-4 py-3 print:hidden", className)}>
      <SignatoryPicker
        compact
        value={value}
        disabled={!canEdit}
        onChange={async (s) => {
          setError(null);
          try {
            await save(s);
          } catch {
            setError("Couldn't save the signature. Try again.");
          }
        }}
      />
      {error && <p className="mt-1 text-sm text-red-600">{error}</p>}
    </div>
  );
}
