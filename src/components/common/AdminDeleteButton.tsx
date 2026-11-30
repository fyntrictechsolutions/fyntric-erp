"use client";

import { Trash2 } from "lucide-react";
import { useState } from "react";
import { useProfile } from "@/components/auth/AuthProvider";
import { friendlyError } from "@/components/resource/RecordEditor";
import { Button } from "@/components/ui/Button";

/**
 * Delete for a document page (proposal, NDA, quick estimate, invoice…). Only admins see it; it asks first.
 * `blocked` explains why it can't be deleted yet (e.g. payments recorded against an invoice).
 */
export function AdminDeleteButton({ what, onDelete, blocked, onError }: { what: string; onDelete: () => Promise<void>; blocked?: string | null; onError: (message: string | null) => void }) {
  const profile = useProfile();
  const [busy, setBusy] = useState(false);
  if (profile.role !== "admin") return null;
  const run = async () => {
    onError(null);
    if (blocked) return onError(blocked);
    if (!window.confirm(`Delete ${what}? This can't be undone.`)) return;
    setBusy(true);
    try {
      await onDelete();
    } catch (e) {
      onError(friendlyError(e));
      setBusy(false);
    }
  };
  return (
    <Button variant="ghost" className="text-red-600 hover:bg-red-500/10 dark:text-red-400" disabled={busy} onClick={() => void run()}>
      <Trash2 className="size-4" /> Delete
    </Button>
  );
}
