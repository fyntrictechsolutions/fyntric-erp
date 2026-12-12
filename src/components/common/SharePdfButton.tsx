"use client";

import { Loader2, Share2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { pdfName, sharePdf, sheetToPdf } from "@/lib/sharePdf";

/**
 * "Share PDF": makes a PDF of the document on the page and opens the phone's share sheet, so it can be
 * sent to WhatsApp (or anywhere) as a file. Desktop browsers that can't share files download it instead.
 * `makePdf` replaces the page capture for documents that have their own PDF (payslips).
 */
export function SharePdfButton({ name, title, makePdf, className }: { name: string; title: string; makePdf?: () => Promise<Blob>; className?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      let blob: Blob;
      if (makePdf) blob = await makePdf();
      else {
        const sheet = document.querySelector<HTMLElement>(".print-sheet");
        if (!sheet) throw new Error("Nothing to share on this page.");
        blob = await sheetToPdf(sheet);
      }
      await sharePdf(blob, pdfName(name), title);
    } catch (e) {
      setError(e instanceof Error && e.message ? `Couldn't make the PDF: ${e.message}` : "Couldn't make the PDF. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className={className}>
      <Button variant="secondary" onClick={() => void run()} disabled={busy} title="Make a PDF and share it (e.g. to WhatsApp)">
        {busy ? <Loader2 className="size-4 animate-spin" /> : <Share2 className="size-4" />} {busy ? "Making PDF…" : "Share PDF"}
      </Button>
      {error && (
        <span role="alert" className="mt-1 block text-xs text-red-600">
          {error}
        </span>
      )}
    </span>
  );
}
