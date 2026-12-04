import { collection, deleteDoc, doc, getDoc, setDoc, writeBatch } from "firebase/firestore";
import { deleteObject, getBlob, getDownloadURL, ref, uploadBytes, uploadBytesResumable } from "firebase/storage";
import { loggedAdd, loggedDelete, loggedSet, loggedUpdate } from "@/lib/audit";
import { db, storage } from "@/lib/firebase";
import type { BaseRecord, UserProfile } from "@/types";

/**
 * A project's own work lists, kept under the project: projects/{id}/tasks (the task board),
 * projects/{id}/assets (files and notes) and projects/{id}/checklist (the delivery checklist).
 * Admins and project managers run them; the rest of the team sees them and moves the tasks
 * assigned to them. Files are in Storage under projects/{id}/{asset id}/.
 */

export type TaskStatus = "todo" | "in_progress" | "in_review" | "done";

export const TASK_COLUMNS: { key: TaskStatus; label: string; dot: string }[] = [
  { key: "todo", label: "To do", dot: "bg-slate-400" },
  { key: "in_progress", label: "In progress", dot: "bg-blue-500" },
  { key: "in_review", label: "In review", dot: "bg-amber-500" },
  { key: "done", label: "Done", dot: "bg-emerald-500" },
];

export interface ProjectTask extends BaseRecord {
  title: string;
  notes?: string;
  status: TaskStatus;
  /** Employee record the task is assigned to. */
  assigneeId?: string | null;
  assigneeName?: string | null;
  dueDate?: string | null;
  /** Position within its column (smaller first). */
  order: number;
}

export interface ProjectAsset extends BaseRecord {
  kind: "file" | "note";
  title: string;
  /** Notes: the text. */
  text?: string;
  /** Files: where it's stored. Opened with openProjectFile, never by a shareable link. */
  path?: string;
  /** Older files only: a download link saved at upload. No longer used to open files. */
  url?: string;
  /** Admins only see it (stored in projects/{id}/adminAssets, files under projects/{id}/admin/...). */
  adminOnly?: boolean;
  /** Set while an admin has made this file or note public: the public link is /public?t={publicToken}. */
  publicToken?: string | null;
  fileName?: string;
  mime?: string;
  size?: number;
}

export interface ChecklistEntry extends BaseRecord {
  text: string;
  done: boolean;
  order: number;
  doneBy?: string | null;
  doneAt?: number | null;
}

type Sub = "tasks" | "assets" | "adminAssets" | "checklist";
/** Admin-only files and notes live in their own list (projects/{id}/adminAssets) that only admins can read. */
const assetList = (adminOnly?: boolean): Sub => (adminOnly ? "adminAssets" : "assets");
const sub = (projectId: string, name: Sub) => collection(db(), "projects", projectId, name);
const item = (projectId: string, name: Sub, id: string) => doc(db(), "projects", projectId, name, id);

const stamp = (profile: UserProfile) => {
  const now = Date.now();
  return { userId: profile.id, userName: profile.displayName, createdBy: profile.id, createdAt: now, updatedAt: now };
};

/** Puts the list in the given order (only the entries whose position changed are written). */
async function saveOrder(projectId: string, name: Sub, ordered: { id: string; order: number }[]) {
  const batch = writeBatch(db());
  let writes = 0;
  ordered.forEach((x, i) => {
    if (x.order === i) return;
    batch.update(item(projectId, name, x.id), { order: i, updatedAt: Date.now() });
    writes++;
  });
  if (writes) await batch.commit();
}

// ---------- Tasks ----------

export async function addTask(projectId: string, input: Pick<ProjectTask, "title" | "assigneeId" | "assigneeName" | "dueDate" | "notes" | "status">, order: number, profile: UserProfile) {
  await loggedAdd(sub(projectId, "tasks"), { ...input, title: input.title.trim(), notes: input.notes?.trim() ?? "", order, ...stamp(profile) });
}

export async function updateTask(projectId: string, id: string, data: Partial<ProjectTask>) {
  await loggedUpdate(item(projectId, "tasks", id), { ...data, updatedAt: Date.now() });
}

export async function deleteTask(projectId: string, id: string) {
  await loggedDelete(item(projectId, "tasks", id));
}

/** After a drag: every column's tasks in their new order, with the moved task's new status. */
export async function moveTask(projectId: string, columns: Record<TaskStatus, ProjectTask[]>, movedId: string, status: TaskStatus) {
  const ordered = Object.values(columns).flatMap((list) => list.map((t, i) => ({ id: t.id, order: t.order, index: i })));
  const batch = writeBatch(db());
  let writes = 0;
  for (const t of ordered) {
    const moved = t.id === movedId;
    if (!moved && t.order === t.index) continue;
    batch.update(item(projectId, "tasks", t.id), { order: t.index, ...(moved ? { status } : {}), updatedAt: Date.now() });
    writes++;
  }
  if (writes) await batch.commit();
}

// ---------- Assets ----------

export async function addNote(projectId: string, title: string, text: string, profile: UserProfile, adminOnly = false) {
  await loggedAdd(sub(projectId, assetList(adminOnly)), { kind: "note", title: title.trim() || "Note", text: text.trim(), adminOnly, ...stamp(profile) });
}

export async function updateNote(projectId: string, note: ProjectAsset, title: string, text: string) {
  await loggedUpdate(item(projectId, assetList(note.adminOnly), note.id), { title: title.trim() || "Note", text: text.trim(), updatedAt: Date.now() });
}

/** Largest file: 25 MB, or 200 MB for video and audio. storage.rules enforces the same. */
export const maxBytes = (f: File) => (/^(video|audio)\//.test(f.type) ? 200 : 25) * 1024 * 1024;

const safeName = (name: string) => name.replace(/[^\w.\- ()]+/g, "_").slice(-120) || "file";

const filePath = (projectId: string, id: string, fileName: string, adminOnly?: boolean) =>
  adminOnly ? `projects/${projectId}/admin/${id}/${fileName}` : `projects/${projectId}/${id}/${fileName}`;

export async function addFile(projectId: string, file: File, profile: UserProfile, onProgress: (fraction: number) => void, adminOnly = false) {
  if (file.size > maxBytes(file)) throw new Error(`${file.name} is too large. Files can be up to ${maxBytes(file) / 1024 / 1024} MB.`);
  const entry = doc(sub(projectId, assetList(adminOnly)));
  const fileName = safeName(file.name);
  const path = filePath(projectId, entry.id, fileName, adminOnly);
  const mime = file.type || "application/octet-stream";
  const target = ref(storage(), path);
  await new Promise<void>((resolve, reject) => {
    const task = uploadBytesResumable(target, file, { contentType: mime, contentDisposition: `inline; filename="${fileName}"` });
    task.on(
      "state_changed",
      (s) => onProgress(s.totalBytes ? s.bytesTransferred / s.totalBytes : 0),
      (err) => reject(new Error((err as { code?: string }).code === "storage/unauthorized" ? "Storage refused the file. It may be too large, or you may not be allowed to add files here." : err.message)),
      () => resolve(),
    );
  });
  // No download link is made or saved: the file opens only through openProjectFile, for signed-in people with access.
  await loggedSet(entry, { kind: "file", title: file.name, path, fileName: file.name, mime, size: file.size, adminOnly, ...stamp(profile) });
}

export async function deleteAsset(projectId: string, asset: ProjectAsset) {
  if (asset.publicToken) await removePublicCopy(asset.publicToken);
  if (asset.path) await deleteObject(ref(storage(), asset.path)).catch(() => undefined);
  await loggedDelete(item(projectId, assetList(asset.adminOnly), asset.id));
}

/**
 * Moves a file or note into (or out of) the admin-only list. Files are copied to the matching storage
 * folder first, so the old copy is deleted only once the new one is saved. A public link is withdrawn
 * when an item becomes admin-only.
 */
export async function setAdminOnly(projectId: string, asset: ProjectAsset, adminOnly: boolean) {
  if (Boolean(asset.adminOnly) === adminOnly) return;
  if (adminOnly && asset.publicToken) await removePublicCopy(asset.publicToken);
  const { id, adminOnly: _was, publicToken: _token, url: _url, ...rest } = asset;
  void _was; void _token; void _url;
  const data: Record<string, unknown> = { ...rest, adminOnly, publicToken: null, updatedAt: Date.now() };
  let oldPath: string | undefined;
  if (asset.kind === "file" && asset.path) {
    const name = asset.path.split("/").pop() || safeName(asset.fileName || "file");
    const path = filePath(projectId, id, name, adminOnly);
    const mime = asset.mime || "application/octet-stream";
    await uploadBytes(ref(storage(), path), await getBlob(ref(storage(), asset.path)), { contentType: mime, contentDisposition: `inline; filename="${name}"` });
    data.path = path;
    oldPath = asset.path;
  }
  await loggedSet(item(projectId, assetList(adminOnly), id), data, undefined, adminOnly ? "Made admin only" : "Shown to the team");
  await loggedDelete(item(projectId, assetList(!adminOnly), id));
  if (oldPath) await deleteObject(ref(storage(), oldPath)).catch(() => undefined);
}

// ---------- Delivery checklist ----------

export async function addChecklistItem(projectId: string, text: string, order: number, profile: UserProfile) {
  await loggedAdd(sub(projectId, "checklist"), { text: text.trim(), done: false, order, doneBy: null, doneAt: null, ...stamp(profile) });
}

export async function setChecklistDone(projectId: string, id: string, done: boolean, profile: UserProfile) {
  await loggedUpdate(item(projectId, "checklist", id), { done, doneBy: done ? profile.displayName : null, doneAt: done ? Date.now() : null, updatedAt: Date.now() });
}

export async function updateChecklistText(projectId: string, id: string, text: string) {
  await loggedUpdate(item(projectId, "checklist", id), { text: text.trim(), updatedAt: Date.now() });
}

export async function deleteChecklistItem(projectId: string, id: string) {
  await loggedDelete(item(projectId, "checklist", id));
}

export const reorderChecklist = (projectId: string, ordered: ChecklistEntry[]) => saveOrder(projectId, "checklist", ordered);

/** Oldest first within the same position, so new entries land at the end. */
export const byOrder = <T extends { order?: number; createdAt?: unknown }>(a: T, b: T) =>
  (Number(a.order) || 0) - (Number(b.order) || 0) || (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0);

// ---------- Opening files privately ----------

/** Fetches a project file as the signed-in user. Storage rules check their access on every fetch. */
export async function projectFileBlob(path: string): Promise<Blob> {
  // When Storage won't let this site read files (its CORS setting), the SDK keeps retrying for minutes. Give up sooner and say why.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error("timeout"), { code: "storage/timeout" })), 20_000);
  });
  try {
    return await Promise.race([getBlob(ref(storage(), path)), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

const VIEWABLE = /^(image|video|audio|text)\/|^application\/pdf$/;

/**
 * Opens a project file in a new tab (or downloads it, for types a browser can't show) from a temporary
 * in-browser copy. The address is a blob: link that only works in this browser session, so there is no
 * link that could be copied and opened by someone else.
 */
/**
 * Saves a file to the device. The link is added to the page before it's clicked (some browsers ignore a
 * click on a detached link) and typed as a plain download so the browser saves it rather than showing it.
 * On an iPhone or iPad Home Screen app, where such links do nothing, the share sheet offers "Save to Files".
 */
export async function saveBlob(blob: Blob, name: string): Promise<void> {
  const file = new File([blob], name, { type: "application/octet-stream" });
  const nav = navigator as Navigator & { standalone?: boolean };
  if (nav.standalone && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: name });
      return;
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 60_000);
}

export async function openProjectFile(asset: ProjectAsset, options: { download?: boolean } = {}): Promise<void> {
  if (!asset.path) throw new Error("This file has no stored copy.");
  const name = asset.fileName || asset.title || "file";
  const viewable = !options.download && VIEWABLE.test(asset.mime ?? "");
  // Open the tab straight away (inside the click) so pop-up blockers allow it, then fill it once the file arrives.
  const tab = viewable ? window.open("", "_blank") : null;
  try {
    const blob = await projectFileBlob(asset.path);
    if (tab) {
      const url = URL.createObjectURL(asset.mime ? new Blob([blob], { type: asset.mime }) : blob);
      tab.location.href = url;
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } else await saveBlob(blob, name);
  } catch (e) {
    tab?.close();
    const code = (e as { code?: string }).code;
    throw new Error(
      code === "storage/unauthorized"
        ? "You don't have access to this file."
        : code === "storage/timeout"
          ? `Couldn't fetch ${name}. File storage isn't allowing this web address to read files (its CORS setting). An admin can fix it: see the README, "Let the browser read files back".`
          : `Couldn't open ${name}.`,
    );
  }
}

// ---------- Making a file or note public ----------

/**
 * The public copy behind a "Make public" link: publicAssets/{token} (anyone with the token can read it,
 * nobody can list them) and, for files, a separate copy at public/{token}/{name} with its own download link.
 * Make private deletes both, so the old link stops working. The private original is never exposed.
 */
export interface PublicAsset {
  kind: "file" | "note";
  title: string;
  text?: string;
  fileName?: string;
  mime?: string;
  size?: number;
  /** Files: where the public copy is stored and its download link. */
  path?: string;
  url?: string;
  from: string;
  projectId: string;
  assetId: string;
  sharedAt: number;
}

const newPublicToken = () => {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(36).padStart(2, "0")).join("").slice(0, 28);
};

export const publicAssetUrl = (token: string) => `${typeof window === "undefined" ? "" : window.location.origin}/public?t=${token}`;

/** Makes a file or note public (admins) and returns its link. A note's public copy shows its text as it is now. */
export async function makeAssetPublic(projectId: string, asset: ProjectAsset, from: string): Promise<string> {
  if (asset.publicToken) await removePublicCopy(asset.publicToken);
  const token = newPublicToken();
  const copy: PublicAsset = { kind: asset.kind, title: asset.title, from, projectId, assetId: asset.id, sharedAt: Date.now() };
  if (asset.kind === "note") copy.text = asset.text ?? "";
  else {
    if (!asset.path) throw new Error("This file has no stored copy.");
    const name = (asset.fileName || asset.title || "file").replace(/[^\w.\- ()]+/g, "_").slice(-120) || "file";
    const path = `public/${token}/${name}`;
    const target = ref(storage(), path);
    const mime = asset.mime || "application/octet-stream";
    await uploadBytes(target, await getBlob(ref(storage(), asset.path)), { contentType: mime, contentDisposition: `inline; filename="${name}"` });
    Object.assign(copy, { fileName: asset.fileName || asset.title, mime, size: asset.size ?? null, path, url: await getDownloadURL(target) });
  }
  await setDoc(doc(db(), "publicAssets", token), copy);
  await loggedUpdate(item(projectId, assetList(asset.adminOnly), asset.id), { publicToken: token, updatedAt: Date.now() }, "Made public");
  return publicAssetUrl(token);
}

/** Back to private: the public copy and its link are deleted. */
export async function makeAssetPrivate(projectId: string, asset: ProjectAsset) {
  if (asset.publicToken) await removePublicCopy(asset.publicToken);
  await loggedUpdate(item(projectId, assetList(asset.adminOnly), asset.id), { publicToken: null, updatedAt: Date.now() }, "Made private");
}

async function removePublicCopy(token: string) {
  const snap = await getDoc(doc(db(), "publicAssets", token)).catch(() => null);
  const path = snap?.exists() ? (snap.data() as PublicAsset).path : undefined;
  if (path) await deleteObject(ref(storage(), path)).catch(() => undefined);
  await deleteDoc(doc(db(), "publicAssets", token)).catch(() => undefined);
}

export async function readPublicAsset(token: string): Promise<PublicAsset | null> {
  const snap = await getDoc(doc(db(), "publicAssets", token));
  return snap.exists() ? (snap.data() as PublicAsset) : null;
}

