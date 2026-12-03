import { collection, deleteDoc, doc, getDocs, setDoc, updateDoc, writeBatch, type DocumentData } from "firebase/firestore";
import { deleteObject, ref, uploadBytesResumable } from "firebase/storage";
import { CHAT_ROLES, ROLE_LABELS, type Role, type UserRole } from "@/config/roles";
import { db, firebaseAuth, storage } from "@/lib/firebase";
import { openProjectFile, type ProjectAsset } from "@/lib/projectWork";
import type { UserProfile } from "@/types";

/** Largest file that can be sent in a chat. Storage rules enforce the same limit. */
export const MAX_CHAT_FILE = 2 * 1024 * 1024;
export const MAX_CHAT_TEXT = 5000;

/** One person in the chat directory (chatUsers/{uid}). */
export interface ChatUser {
  id: string;
  name: string;
  role: Role;
  photoURL?: string | null;
}

export interface ChatLast {
  text: string;
  from: string;
  fromName: string;
  at: number;
  file?: boolean;
}

/** chats/{id}: a direct chat (id dm_{uid}_{uid}) or a group. */
export interface Chat {
  id: string;
  type: "direct" | "group";
  members: string[];
  name?: string;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
  last?: ChatLast | null;
  /** When each member last read the chat (ms). */
  reads?: Record<string, number>;
}

export interface ChatFile {
  name: string;
  size: number;
  mime: string;
  path: string;
}

/** chats/{id}/messages/{id} */
export interface ChatMessage {
  id: string;
  from: string;
  fromName: string;
  text: string;
  file?: ChatFile;
  createdAt: number;
}

export const canChat = (role: UserRole) => (CHAT_ROLES as string[]).includes(role);

export const directId = (a: string, b: string) => `dm_${[a, b].sort().join("_")}`;

export const roleLabel = (role: Role) => ROLE_LABELS[role] ?? role;

/** A chat's title for the person looking at it: the group name, or the other person's name. */
export function chatTitle(chat: Chat, me: string, people: Map<string, ChatUser>): string {
  if (chat.type === "group") return chat.name || "Group";
  const other = chat.members.find((m) => m !== me) ?? me;
  return people.get(other)?.name ?? "Former member";
}

export function otherMember(chat: Chat, me: string): string | undefined {
  return chat.type === "direct" ? chat.members.find((m) => m !== me) : undefined;
}

/** True when the chat has a message from someone else that this person hasn't read yet. */
export function isUnread(chat: Chat, me: string): boolean {
  const last = chat.last;
  return Boolean(last && last.from !== me && last.at > (chat.reads?.[me] ?? 0));
}

export const fromChatDoc = (id: string, data: DocumentData) => ({ id, ...data }) as Chat;

// ---------- Directory ----------

/** Adds or refreshes the signed-in person's own directory entry. */
export async function syncOwnEntry(profile: UserProfile) {
  if (!canChat(profile.role)) return;
  await setDoc(doc(db(), "chatUsers", profile.id), {
    name: profile.displayName || profile.email || "Unnamed",
    role: profile.role,
    photoURL: profile.photoURL ?? null,
    updatedAt: Date.now(),
  });
}

/**
 * Admins only: brings the whole directory in step with Users & roles, so everyone who can chat is listed
 * (even before they open Chat) and people who were disabled or moved to Investor or Viewer drop out.
 */
export async function syncDirectory(existing: ChatUser[]) {
  const users = await getDocs(collection(db(), "users"));
  const have = new Map(existing.map((u) => [u.id, u]));
  const batch = writeBatch(db());
  let writes = 0;
  const keep = new Set<string>();
  for (const d of users.docs) {
    const u = d.data() as UserProfile;
    if (u.active !== true || !canChat(u.role)) continue;
    keep.add(d.id);
    const name = u.displayName || u.email || "Unnamed";
    const cur = have.get(d.id);
    if (cur && cur.name === name && cur.role === u.role && (cur.photoURL ?? null) === (u.photoURL ?? null)) continue;
    batch.set(doc(db(), "chatUsers", d.id), { name, role: u.role, photoURL: u.photoURL ?? null, updatedAt: Date.now() });
    writes++;
  }
  for (const u of existing) {
    if (!keep.has(u.id)) {
      batch.delete(doc(db(), "chatUsers", u.id));
      writes++;
    }
  }
  if (writes) await batch.commit();
}

// ---------- Chats ----------

/** Opens (creating if needed) the direct chat between the signed-in person and someone else. */
export async function openDirect(me: string, other: string, known: Chat[]): Promise<string> {
  const id = directId(me, other);
  if (known.some((c) => c.id === id)) return id;
  const now = Date.now();
  await setDoc(doc(db(), "chats", id), { type: "direct", members: [me, other].sort(), createdBy: me, createdAt: now, updatedAt: now, last: null, reads: {} });
  return id;
}

export async function createGroup(profile: UserProfile, name: string, memberIds: string[]): Promise<string> {
  const now = Date.now();
  const members = [...new Set([profile.id, ...memberIds])];
  const ref = doc(collection(db(), "chats"));
  await setDoc(ref, { type: "group", name: name.trim(), members, createdBy: profile.id, createdAt: now, updatedAt: now, last: null, reads: {} });
  return ref.id;
}

export async function updateGroup(chat: Chat, name: string, members: string[]) {
  await updateDoc(doc(db(), "chats", chat.id), { name: name.trim(), members: [...new Set(members)], updatedAt: Date.now() });
}

/** Deletes a group with its messages and files. */
export async function deleteGroup(chat: Chat) {
  const msgs = await getDocs(collection(db(), "chats", chat.id, "messages"));
  for (let i = 0; i < msgs.docs.length; i += 400) {
    const batch = writeBatch(db());
    for (const d of msgs.docs.slice(i, i + 400)) batch.delete(d.ref);
    await batch.commit();
  }
  await Promise.all(
    msgs.docs.map((d) => {
      const path = (d.data() as ChatMessage).file?.path;
      return path ? deleteObject(ref(storage(), path)).catch(() => undefined) : undefined;
    }),
  );
  await deleteDoc(doc(db(), "chats", chat.id));
}

export async function markRead(chatId: string, me: string) {
  await updateDoc(doc(db(), "chats", chatId), { [`reads.${me}`]: Date.now() }).catch(() => undefined);
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** Sends a message (and optional file, up to 2 MB), updates the chat preview, and asks for push notifications. */
export async function sendMessage(profile: UserProfile, chat: Chat, text: string, file: File | null, onProgress?: (pct: number) => void) {
  const body = text.trim().slice(0, MAX_CHAT_TEXT);
  if (!body && !file) return;
  if (file && file.size > MAX_CHAT_FILE) throw new Error(`${file.name} is ${formatBytes(file.size)}. Files can be up to 2 MB.`);
  const msgRef = doc(collection(db(), "chats", chat.id, "messages"));
  let stored: ChatFile | undefined;
  if (file) {
    const name = file.name.replace(/[/\\]/g, "-") || "file";
    const path = `chats/${chat.id}/${msgRef.id}/${name}`;
    const task = uploadBytesResumable(ref(storage(), path), file, { contentType: file.type || "application/octet-stream" });
    await new Promise<void>((resolve, reject) =>
      task.on("state_changed", (s) => onProgress?.(Math.round((s.bytesTransferred / Math.max(s.totalBytes, 1)) * 100)), reject, () => resolve()),
    );
    stored = { name, size: file.size, mime: file.type || "application/octet-stream", path };
  }
  const now = Date.now();
  const fromName = profile.displayName || profile.email || "Someone";
  await setDoc(msgRef, { from: profile.id, fromName, text: body, ...(stored ? { file: stored } : {}), createdAt: now });
  const last: ChatLast = { text: body || stored?.name || "", from: profile.id, fromName, at: now, ...(stored ? { file: true } : {}) };
  await updateDoc(doc(db(), "chats", chat.id), { last, updatedAt: now, [`reads.${profile.id}`]: now });
  void notifyMembers(chat.id, msgRef.id);
}

/** Asks the server to send push notifications to the chat's other members. Quietly does nothing if push isn't set up. */
async function notifyMembers(chatId: string, messageId: string) {
  try {
    const token = await firebaseAuth().currentUser?.getIdToken();
    if (!token) return;
    await fetch("/api/chat-push", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ chatId, messageId }),
      keepalive: true,
    });
  } catch {
    // Notifications are best-effort.
  }
}

/** Opens a chat file from a private in-browser copy (Storage checks the person is in the chat). */
export function openChatFile(file: ChatFile) {
  return openProjectFile({ path: file.path, fileName: file.name, title: file.name, mime: file.mime } as ProjectAsset);
}

export const isImage = (f?: ChatFile) => Boolean(f && /^image\/(png|jpe?g|gif|webp|avif|bmp|svg\+xml)$/.test(f.mime));
