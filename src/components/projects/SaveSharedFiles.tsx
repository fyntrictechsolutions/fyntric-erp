"use client";

import { CheckCircle2, FileText, FolderKanban, Search, Share2 } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useProfile } from "@/components/auth/AuthProvider";
import { friendlyError } from "@/components/resource/RecordEditor";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { inputClasses } from "@/components/ui/fieldStyles";
import { PageHeader } from "@/components/ui/PageHeader";
import { Spinner } from "@/components/ui/Spinner";
import { hasRole } from "@/config/roles";
import { useModuleRecords } from "@/hooks/useCollection";
import { moduleAccess } from "@/lib/access";
import { formatBytes } from "@/lib/gallery";
import { addFile } from "@/lib/projectWork";
import { byLastOpened, markOpened, useRecentOpens } from "@/lib/recentOpens";
import type { BaseRecord } from "@/types";

const CACHE = "shared-files";

/** Files the service worker kept from a share (see public/sw.js), oldest first. */
async function readShared(): Promise<{ key: Request; file: File }[]> {
  if (typeof caches === "undefined") return [];
  const cache = await caches.open(CACHE);
  const keys = await cache.keys();
  const out: { key: Request; file: File }[] = [];
  for (const key of keys) {
    const res = await cache.match(key);
    if (!res) continue;
    const name = decodeURIComponent(res.headers.get("X-File-Name") || "file");
    const blob = await res.blob();
    out.push({ key, file: new File([blob], name, { type: res.headers.get("Content-Type") || blob.type }) });
  }
  return out;
}

async function clearShared() {
  if (typeof caches !== "undefined") await caches.delete(CACHE);
}

/**
 * "Save to project": opened when a file is shared to the installed app from another app (e.g. a PDF from
 * WhatsApp on Android). Pick a project and the files go into its Assets, private like any other upload.
 */
export function SaveSharedFiles() {
  const profile = useProfile();
  const params = useSearchParams();
  const [files, setFiles] = useState<{ key: Request; file: File }[] | null>(null);
  const [search, setSearch] = useState("");
  const [progress, setProgress] = useState<{ index: number; fraction: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ id: string; name: string; count: number } | null>(null);

  useEffect(() => {
    readShared().then(setFiles, () => setFiles([]));
  }, []);

  const { data, loading } = useModuleRecords("projects", profile);
  const opens = useRecentOpens(profile.id, "projects");
  const manages = moduleAccess("projects", profile).isManager;
  // Admins and project managers add files to any project; Other Staff to the projects whose team they're in.
  const projects = useMemo(() => {
    const mine = data.filter(
      (p) => manages || (hasRole(profile, "staff") && Boolean(profile.employeeId) && ((p.teamIds as string[] | undefined) ?? []).includes(profile.employeeId!)),
    );
    const open = mine.filter((p) => !["completed", "cancelled"].includes(String(p.status)));
    const term = search.trim().toLowerCase();
    const list = term ? mine.filter((p) => [p.name, p.code, p.clientIdLabel].some((v) => String(v ?? "").toLowerCase().includes(term))) : open;
    return byLastOpened(list, opens);
  }, [data, manages, profile, search, opens]);

  const save = async (project: BaseRecord) => {
    if (!files?.length) return;
    setError(null);
    try {
      for (let i = 0; i < files.length; i++) {
        setProgress({ index: i, fraction: 0 });
        await addFile(project.id, files[i].file, profile, (fraction) => setProgress({ index: i, fraction }));
      }
      await clearShared();
      markOpened(profile.id, "projects", project.id).catch(() => undefined);
      setDone({ id: project.id, name: String(project.name ?? "the project"), count: files.length });
      setFiles([]);
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setProgress(null);
    }
  };

  const discard = async () => {
    await clearShared();
    setFiles([]);
  };

  const missed = params.get("error");
  const note = params.get("note");

  if (done) {
    return (
      <div className="animate-fade-up mx-auto max-w-xl">
        <Card className="p-8 text-center">
          <CheckCircle2 className="mx-auto size-10 text-emerald-600" aria-hidden />
          <p className="mt-3 font-display text-lg font-semibold text-foreground">
            {done.count === 1 ? "File saved" : `${done.count} files saved`} to {done.name}
          </p>
          <p className="mt-1 text-sm text-muted">It&apos;s in the project&apos;s Assets, private to the team like any other upload.</p>
          <div className="mt-5 flex justify-center">
            <Link href={`/projects/view?id=${done.id}&tab=assets`} className="inline-flex h-10 items-center rounded-lg bg-brand-600 px-4 text-sm font-medium text-white hover:bg-brand-700">
              Open the project&apos;s Assets
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="animate-fade-up mx-auto max-w-2xl">
      <PageHeader title="Save to project" description="Files shared to the app from another app, such as a PDF from WhatsApp. Pick the project to keep them in." />

      {files === null ? (
        <div className="grid place-items-center py-16">
          <Spinner />
        </div>
      ) : files.length === 0 ? (
        <Card>
          <EmptyState
            icon={Share2}
            title={missed ? "The file didn't come through" : "No shared files waiting"}
            description={
              missed
                ? "Open the Fyntric ERP app once, then share the file again."
                : "On an Android phone, open a file in another app (e.g. a PDF in WhatsApp), tap Share and choose Fyntric ERP. It needs the installed app: if Fyntric ERP isn't in the list, remove the app and install it again from Chrome."
            }
          />
        </Card>
      ) : (
        <>
          <Card className="mb-4 p-4">
            <p className="text-sm font-medium text-foreground">{files.length === 1 ? "1 file" : `${files.length} files`} to save</p>
            <ul className="mt-2 space-y-1.5">
              {files.map(({ file }, i) => (
                <li key={i} className="flex items-center gap-2 text-sm">
                  <FileText className="size-4 shrink-0 text-subtle" aria-hidden />
                  <span className="min-w-0 flex-1 truncate text-foreground">{file.name}</span>
                  <span className="shrink-0 text-xs text-subtle">{progress?.index === i ? `${Math.round(progress.fraction * 100)}%` : formatBytes(file.size)}</span>
                </li>
              ))}
            </ul>
            {note && <p className="mt-2 truncate text-xs text-subtle">{note}</p>}
            <button type="button" onClick={() => void discard()} disabled={progress !== null} className="mt-3 text-xs font-medium text-muted hover:text-red-600">
              Discard
            </button>
          </Card>

          {error && <p className="mb-4 rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">{error}</p>}

          <Card className="overflow-hidden">
            <div className="border-b border-line p-3">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle" aria-hidden />
                <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search projects (finished ones too)…" className={`${inputClasses} pl-9`} aria-label="Search projects" />
              </div>
            </div>
            {loading ? (
              <div className="grid place-items-center py-10">
                <Spinner />
              </div>
            ) : projects.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-muted">{data.length ? "No matching projects you can add files to." : "You don't have projects you can add files to."}</p>
            ) : (
              <ul className="divide-y divide-line">
                {projects.map((p) => (
                  <li key={p.id} className="flex items-center gap-3 px-4 py-3">
                    <FolderKanban className="size-5 shrink-0 text-subtle" aria-hidden />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-foreground">{String(p.name ?? "Project")}</p>
                      <p className="truncate text-xs text-muted">{[p.code, p.clientIdLabel].filter(Boolean).map(String).join(" · ")}</p>
                    </div>
                    <Button size="sm" onClick={() => void save(p)} disabled={progress !== null} aria-label={`Save to ${String(p.name ?? "project")}`}>
                      Save here
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
