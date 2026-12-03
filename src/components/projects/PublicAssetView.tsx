"use client";

import { Check, Copy, Download, FileText } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { formatBytes } from "@/lib/gallery";
import { readPublicAsset, type PublicAsset } from "@/lib/projectWork";

/** The public page behind a "Make public" link: a note's text, or a file to view and download. */
export function PublicAssetView() {
  const token = useSearchParams().get("t");
  const [state, setState] = useState<{ token: string; asset: PublicAsset | null } | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!token) return;
    let live = true;
    readPublicAsset(token)
      .then((asset) => live && setState({ token, asset }))
      .catch(() => live && setState({ token, asset: null }));
    return () => {
      live = false;
    };
  }, [token]);

  const current = state && state.token === token ? state : null;
  if (token && !current) return <p className="py-24 text-center text-sm text-slate-500">Loading…</p>;
  const asset = current?.asset;
  if (!asset)
    return (
      <div className="mx-auto max-w-md px-6 py-24 text-center">
        <p className="text-lg font-semibold text-slate-900">This link isn&apos;t available</p>
        <p className="mt-2 text-sm text-slate-600">It may have been made private again. Please ask the sender for a new link.</p>
      </div>
    );

  const isImage = asset.mime?.startsWith("image/");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(asset.text ?? "");
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked: the text can still be selected by hand.
    }
  };

  return (
    <div className="min-h-dvh bg-slate-100 px-3 py-6 sm:px-6 sm:py-10">
      <div className="mx-auto max-w-3xl">
        <p className="mb-3 text-sm text-slate-600">Shared by {asset.from}</p>
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          {asset.kind === "note" ? (
            <div className="p-5 sm:p-7">
              <div className="flex items-start justify-between gap-3">
                <h1 className="text-xl font-semibold text-slate-900">{asset.title}</h1>
                <button type="button" onClick={() => void copy()} className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 px-3 text-sm font-medium text-slate-700 hover:bg-slate-50">
                  {copied ? <Check className="size-4" /> : <Copy className="size-4" />} {copied ? "Copied" : "Copy text"}
                </button>
              </div>
              <p className="mt-4 text-sm leading-relaxed whitespace-pre-line break-words text-slate-800">{asset.text}</p>
            </div>
          ) : (
            <>
              {isImage && asset.url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={asset.url} alt={asset.title} className="max-h-[70dvh] w-full bg-slate-50 object-contain" />
              ) : (
                <div className="grid h-48 place-items-center bg-slate-50">
                  <FileText className="size-12 text-slate-400" aria-hidden />
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-3 p-5">
                <div className="min-w-0">
                  <h1 className="truncate text-lg font-semibold text-slate-900">{asset.fileName || asset.title}</h1>
                  {asset.size ? <p className="text-sm text-slate-500">{formatBytes(asset.size)}</p> : null}
                </div>
                <a href={asset.url} target="_blank" rel="noreferrer" className="inline-flex h-10 items-center gap-2 rounded-lg bg-slate-900 px-4 text-sm font-medium text-white hover:bg-slate-700">
                  <Download className="size-4" /> Open / download
                </a>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
