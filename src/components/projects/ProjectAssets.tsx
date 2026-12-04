"use client";

import { Check, Copy, Download, ExternalLink, FileText, Film, Globe, Image as ImageIcon, Loader2, Lock, Music, NotebookPen, Pencil, Plus, ShieldCheck, ShieldOff, Trash2, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useProfile } from "@/components/auth/AuthProvider";
import { useSettings } from "@/components/settings/SettingsProvider";
import { friendlyError } from "@/components/resource/RecordEditor";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { inputClasses, labelClasses } from "@/components/ui/fieldStyles";
import { Modal } from "@/components/ui/Modal";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/format";
import { formatBytes } from "@/lib/gallery";
import { addFile, addNote, deleteAsset, makeAssetPrivate, makeAssetPublic, openProjectFile, projectFileBlob, publicAssetUrl, setAdminOnly, updateNote, type ProjectAsset } from "@/lib/projectWork";
import type { ProjectWork } from "./ProjectDetail";

function KindIcon({ mime = "", className }: { mime?: string; className?: string }) {
  if (mime.startsWith("image/")) return <ImageIcon className={className} aria-hidden />;
  if (mime.startsWith("video/")) return <Film className={className} aria-hidden />;
  if (mime.startsWith("audio/")) return <Music className={className} aria-hidden />;
  return <FileText className={className} aria-hidden />;
}

/** Files (designs, documents, credentials sheets) and notes for the project. */
export function ProjectAssets({ projectId, manages, contributes, assets, loading }: ProjectWork & { assets: ProjectAsset[]; loading: boolean }) {
  const profile = useProfile();
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState<{ name: string; progress: number } | null>(null);
  const [note, setNote] = useState<ProjectAsset | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "file" | "note">("all");
  // Admins: upload new files straight into the admin-only list.
  const [adminNew, setAdminNew] = useState(false);
  const isAdmin = profile.role === "admin";
  const sorted = useMemo(() => [...assets].sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0)), [assets]);
  const shown = sorted.filter((a) => filter === "all" || a.kind === filter);

  const upload = async (list: FileList | null) => {
    if (!list?.length) return;
    setError(null);
    try {
      for (const f of Array.from(list)) {
        setUploading({ name: f.name, progress: 0 });
        await addFile(projectId, f, profile, (p) => setUploading({ name: f.name, progress: p }), isAdmin && adminNew);
      }
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setUploading(null);
      if (input.current) input.current.value = "";
    }
  };

  const remove = async (a: ProjectAsset) => {
    if (!window.confirm(`Delete ${a.kind === "file" ? a.fileName || a.title : "this note"}?`)) return;
    try {
      await deleteAsset(projectId, a);
    } catch (e) {
      setError(friendlyError(e));
    }
  };

  const files = assets.filter((a) => a.kind === "file").length;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-1.5">
          {(
            [
              ["all", `All ${assets.length}`],
              ["file", `Files ${files}`],
              ["note", `Notes ${assets.length - files}`],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setFilter(k)}
              className={cn(
                "rounded-full border px-3 py-1 text-xs font-medium",
                filter === k ? "border-brand-500 bg-accent-soft text-accent" : "border-line text-muted hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>
        {contributes && (
          <div className="flex flex-wrap items-center justify-end gap-2">
            {isAdmin && (
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-sm text-muted" title="New notes and uploads are seen by admins only">
                <input type="checkbox" checked={adminNew} onChange={(e) => setAdminNew(e.target.checked)} className="size-4 accent-violet-600" />
                <ShieldCheck className="size-4 text-violet-600" aria-hidden /> Admin only
              </label>
            )}
            <input ref={input} type="file" multiple className="hidden" onChange={(e) => upload(e.target.files)} />
            <Button variant="secondary" onClick={() => setNote("new")}>
              <NotebookPen className="size-4" /> Add note
            </Button>
            <Button onClick={() => input.current?.click()} disabled={Boolean(uploading)}>
              <Upload className="size-4" /> Upload files
            </Button>
          </div>
        )}
      </div>

      {profile.role === "admin" && (
        <div className="flex gap-2.5 rounded-lg border border-line bg-tint px-3 py-2.5 text-sm text-muted">
          <Lock className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden />
          <p>
            <span className="font-medium text-foreground">Private by default (only admins see this note).</span> Files and notes here have no shareable link. Each
            time someone opens a file or a preview loads, the ERP fetches it for that signed-in person, and Storage checks they may see this project (admins,
            project managers, HR, sales, investors, viewers, and Other Staff on the team; never clients). It opens from a temporary copy in their browser, so a
            link copied from the address bar won&apos;t open for anyone else. To share one with someone outside, click <Globe className="inline size-3.5 align-[-2px]" aria-label="Make public" /> on
            it: that makes a separate public copy with its own link. Make private deletes the copy, and the link stops working. A note&apos;s public copy keeps the text it had when you made it public.
            For keys, certificates (.pem) and passwords, use <ShieldCheck className="inline size-3.5 align-[-2px] text-violet-600" aria-label="Admin only" /> <span className="font-medium text-foreground">Admin only</span>:
            those items are kept apart and only admins can see or open them; the server refuses everyone else, and they can&apos;t be made public.
          </p>
        </div>
      )}
      {error && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">{error}</p>}
      {uploading && (
        <Card className="p-3 text-sm">
          <p className="truncate text-muted">Uploading {uploading.name}…</p>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-tint-strong">
            <div className="h-full bg-brand-500 transition-all" style={{ width: `${Math.round(uploading.progress * 100)}%` }} />
          </div>
        </Card>
      )}

      {loading && !assets.length ? (
        <p className="py-8 text-center text-sm text-muted">Loading…</p>
      ) : !shown.length ? (
        <Card className="px-5 py-10 text-center text-sm text-muted">
          {assets.length ? "Nothing here." : contributes ? "No files or notes yet. Upload designs, documents or logins, or write a note." : "No files or notes yet."}
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((a) => (a.kind === "note" ? <NoteCard key={a.id} note={a} projectId={projectId} onError={setError} manages={manages} canEdit={manages || (Boolean(contributes) && a.userId === profile.id)} onEdit={() => setNote(a)} onDelete={() => remove(a)} /> : <FileCard key={a.id} file={a} projectId={projectId} onError={setError} manages={manages} onOpen={() => openProjectFile(a).catch((e) => setError(friendlyError(e)))} onDownload={() => openProjectFile(a, { download: true })} onDelete={() => remove(a)} />))}
        </div>
      )}

      {note && <NoteEditor projectId={projectId} note={note === "new" ? null : note} adminDefault={isAdmin && adminNew} onClose={() => setNote(null)} />}
    </div>
  );
}

/** An image preview fetched for the signed-in user (no shareable link). */
function PrivateImage({ path, alt }: { path: string; alt: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let url: string | null = null;
    let live = true;
    projectFileBlob(path)
      .then((blob) => {
        if (!live) return;
        url = URL.createObjectURL(blob);
        setSrc(url);
      })
      .catch(() => undefined);
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [path]);
  // eslint-disable-next-line @next/next/no-img-element
  return src ? <img src={src} alt={alt} className="h-36 w-full bg-tint object-cover" /> : <div className="h-36 w-full animate-pulse bg-tint" />;
}

/** Admins only: Make public (a separate public copy with its own link), copy that link, or make it private again. */
function PublicButton({ projectId, asset, onError }: { projectId: string; asset: ProjectAsset; onError: (m: string | null) => void }) {
  const profile = useProfile();
  const settings = useSettings();
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  if (profile.role !== "admin" || asset.adminOnly) return null;
  const copyLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("Copy this public link:", url);
    }
  };
  const run = async (fn: () => Promise<void>) => {
    onError(null);
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      onError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };
  const what = asset.kind === "note" ? "this note" : asset.fileName || asset.title;
  if (!asset.publicToken)
    return (
      <button
        type="button"
        disabled={busy}
        onClick={() =>
          window.confirm(`Make ${what} public? Anyone with the link will be able to open it, without signing in.`) &&
          void run(async () => copyLink(await makeAssetPublic(projectId, asset, settings.business.name || "Fyntric Tech")))
        }
        className="rounded p-1 text-subtle hover:text-foreground disabled:opacity-50"
        aria-label="Make public"
        title="Make public"
      >
        <Globe className="size-4" />
      </button>
    );
  return (
    <>
      <button type="button" onClick={() => void copyLink(publicAssetUrl(asset.publicToken!))} className="rounded p-1 text-emerald-600 hover:text-emerald-700" aria-label="Copy public link" title="Public: copy link">
        {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => window.confirm(`Make ${what} private? The public link will stop working.`) && void run(() => makeAssetPrivate(projectId, asset))}
        className="rounded p-1 text-emerald-600 hover:text-foreground disabled:opacity-50"
        aria-label="Make private"
        title="Public: make private"
      >
        <Lock className="size-4" />
      </button>
    </>
  );
}

/** Admins only: move an item into (or out of) the admin-only list. */
function AdminOnlyButton({ projectId, asset, onError }: { projectId: string; asset: ProjectAsset; onError: (m: string | null) => void }) {
  const profile = useProfile();
  const [busy, setBusy] = useState(false);
  if (profile.role !== "admin") return null;
  const what = asset.kind === "note" ? "this note" : asset.fileName || asset.title;
  const toggle = async () => {
    const on = !asset.adminOnly;
    const ask = on
      ? `Make ${what} admin only? Only admins will see it.${asset.publicToken ? " Its public link will stop working." : ""}`
      : `Show ${what} to the project team again?`;
    if (!window.confirm(ask)) return;
    onError(null);
    setBusy(true);
    try {
      await setAdminOnly(projectId, asset, on);
    } catch (e) {
      onError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };
  const Icon = asset.adminOnly ? ShieldOff : ShieldCheck;
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => void toggle()}
      className={cn("rounded p-1 hover:text-foreground disabled:opacity-50", asset.adminOnly ? "text-violet-600" : "text-subtle")}
      aria-label={asset.adminOnly ? "Show to team" : "Make admin only"}
      title={asset.adminOnly ? "Admin only: show to the team" : "Make admin only"}
    >
      <Icon className="size-4" />
    </button>
  );
}

function PublicBadge({ asset }: { asset: ProjectAsset }) {
  if (asset.adminOnly)
    return <span className="ml-1.5 rounded-full bg-violet-500/10 px-1.5 py-0.5 align-middle text-[10px] font-semibold tracking-wide text-violet-700 uppercase dark:text-violet-300">Admin only</span>;
  return asset.publicToken ? <span className="ml-1.5 rounded-full bg-emerald-500/10 px-1.5 py-0.5 align-middle text-[10px] font-semibold tracking-wide text-emerald-700 uppercase dark:text-emerald-300">Public</span> : null;
}

function FileCard({ file, projectId, onError, manages, onOpen, onDownload, onDelete }: { file: ProjectAsset; projectId: string; onError: (m: string | null) => void; manages: boolean; onOpen: () => void; onDownload: () => Promise<void>; onDelete: () => void }) {
  const isImage = file.mime?.startsWith("image/");
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const download = async () => {
    if (downloading) return;
    setDownloading(true);
    setDownloadError(null);
    try {
      await onDownload();
    } catch (e) {
      setDownloadError(friendlyError(e));
    } finally {
      setDownloading(false);
    }
  };
  return (
    <Card className="group flex flex-col overflow-hidden">
      <button type="button" onClick={onOpen} className="block w-full text-left" aria-label={`Open ${file.fileName || file.title}`}>
        {isImage && file.path ? (
          <PrivateImage path={file.path} alt={file.title} />
        ) : (
          <div className="grid h-36 place-items-center bg-tint">
            <KindIcon mime={file.mime} className="size-10 text-subtle" />
          </div>
        )}
      </button>
      <div className="flex items-start gap-2 p-3">
        <div className="min-w-0 flex-1">
          <button type="button" onClick={onOpen} className="block max-w-full truncate text-left text-sm font-medium text-foreground hover:text-accent hover:underline" title={file.fileName}>
            {file.fileName || file.title}
          </button>
          <PublicBadge asset={file} />
          <p className="text-xs text-subtle">
            {formatBytes(file.size)} · {String(file.userName ?? "")} · {formatDate(Number(file.createdAt))}
          </p>
        </div>
        <AdminOnlyButton projectId={projectId} asset={file} onError={onError} />
        <PublicButton projectId={projectId} asset={file} onError={onError} />
        <button type="button" onClick={onOpen} className="rounded p-1 text-subtle hover:text-foreground" aria-label="Open" title="Open">
          <ExternalLink className="size-4" />
        </button>
        <button type="button" onClick={() => void download()} disabled={downloading} className="rounded p-1 text-subtle hover:text-foreground disabled:cursor-wait" aria-label={`Download ${file.fileName || file.title}`} title={downloading ? "Downloading…" : "Download"}>
          {downloading ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
        </button>
        {manages && (
          <button type="button" onClick={onDelete} className="rounded p-1 text-subtle hover:text-red-600" aria-label={`Delete ${file.fileName}`}>
            <Trash2 className="size-4" />
          </button>
        )}
      </div>
      {downloadError && (
        <p className="mx-3 mb-3 rounded-md bg-red-500/10 px-2 py-1.5 text-xs text-red-700 dark:text-red-300" role="alert">
          {downloadError}
        </p>
      )}
    </Card>
  );
}

function NoteCard({ note, projectId, onError, manages, canEdit, onEdit, onDelete }: { note: ProjectAsset; projectId: string; onError: (m: string | null) => void; manages: boolean; canEdit: boolean; onEdit: () => void; onDelete: () => void }) {
  return (
    <Card className="flex flex-col border-amber-500/30 bg-amber-500/5 p-4">
      <div className="flex items-start gap-2">
        <NotebookPen className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />
        <p className="min-w-0 flex-1 font-medium break-words text-foreground">
          {note.title}
          <PublicBadge asset={note} />
        </p>
        <AdminOnlyButton projectId={projectId} asset={note} onError={onError} />
        <PublicButton projectId={projectId} asset={note} onError={onError} />
        {canEdit && (
          <button type="button" onClick={onEdit} className="rounded p-1 text-subtle hover:text-foreground" aria-label="Edit note">
            <Pencil className="size-3.5" />
          </button>
        )}
        {manages && (
          <button type="button" onClick={onDelete} className="rounded p-1 text-subtle hover:text-red-600" aria-label="Delete note">
            <Trash2 className="size-3.5" />
          </button>
        )}
      </div>
      {note.text && <p className="mt-2 max-h-48 overflow-y-auto text-sm whitespace-pre-line break-words text-body">{note.text}</p>}
      <p className="mt-auto pt-3 text-xs text-subtle">
        {String(note.userName ?? "")} · {formatDate(Number(note.updatedAt ?? note.createdAt))}
      </p>
    </Card>
  );
}

function NoteEditor({ projectId, note, adminDefault, onClose }: { projectId: string; note: ProjectAsset | null; adminDefault: boolean; onClose: () => void }) {
  const profile = useProfile();
  const [adminOnly, setAdminOnlyNew] = useState(adminDefault);
  const [title, setTitle] = useState(note?.title ?? "");
  const [text, setText] = useState(note?.text ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      if (note) await updateNote(projectId, note, title, text);
      else await addNote(projectId, title, text, profile, profile.role === "admin" && adminOnly);
      onClose();
    } catch (e) {
      setError(friendlyError(e));
      setSaving(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={note ? "Edit note" : "New note"}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="note-form" disabled={saving || !text.trim()}>
            <Plus className="size-4" /> {saving ? "Saving…" : note ? "Save" : "Add note"}
          </Button>
        </>
      }
    >
      <form
        id="note-form"
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {error && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">{error}</p>}
        <div>
          <label htmlFor="note-title" className={labelClasses}>Title</label>
          <input id="note-title" className={inputClasses} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Hosting details" />
        </div>
        <div>
          <label htmlFor="note-text" className={labelClasses}>Note<span className="text-red-500"> *</span></label>
          <textarea id="note-text" required rows={8} autoFocus className={inputClasses} value={text} onChange={(e) => setText(e.target.value)} />
        </div>
        {!note && profile.role === "admin" && (
          <label className="flex cursor-pointer items-start gap-2 text-sm">
            <input type="checkbox" checked={adminOnly} onChange={(e) => setAdminOnlyNew(e.target.checked)} className="mt-0.5 size-4 accent-violet-600" />
            <span>
              <span className="font-medium text-foreground">Admin only</span>
              <span className="block text-xs text-muted">For keys, passwords and other secrets. Only admins can see it.</span>
            </span>
          </label>
        )}
      </form>
    </Modal>
  );
}
