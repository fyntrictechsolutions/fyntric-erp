"use client";

import { collection, limitToLast, onSnapshot, orderBy, query } from "firebase/firestore";
import { ArrowLeft, Bell, BellOff, Check, CheckCheck, FileText, Loader2, MessageCircle, MessageSquarePlus, Paperclip, Search, SendHorizontal, Users, X } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useProfile } from "@/components/auth/AuthProvider";
import { setOpenChat, useChats } from "@/components/chat/ChatProvider";
import { GroupDialog } from "@/components/chat/GroupDialog";
import { Modal } from "@/components/ui/Modal";
import { useLiveQuery } from "@/hooks/useCollection";
import { EmptyState } from "@/components/ui/EmptyState";
import {
  canChat,
  chatTitle,
  formatBytes,
  isImage,
  isUnread,
  markRead,
  MAX_CHAT_FILE,
  MAX_CHAT_TEXT,
  openChatFile,
  openDirect,
  otherMember,
  roleLabel,
  sendMessage,
  syncDirectory,
  type Chat,
  type ChatFile,
  type ChatMessage,
  type ChatUser,
} from "@/lib/chat";
import { cn } from "@/lib/cn";
import { db } from "@/lib/firebase";
import { projectFileBlob } from "@/lib/projectWork";
import { disablePush, enablePush, pushState, type PushState } from "@/lib/push";
import type { BaseRecord } from "@/types";

const COLORS = ["bg-sky-600", "bg-emerald-600", "bg-violet-600", "bg-amber-600", "bg-rose-600", "bg-teal-600", "bg-indigo-600", "bg-orange-600"];
const colorOf = (id: string) => COLORS[[...id].reduce((n, c) => n + c.charCodeAt(0), 0) % COLORS.length];
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";

function Avatar({ id, name, group, size = "md" }: { id: string; name: string; group?: boolean; size?: "sm" | "md" }) {
  return (
    <span className={cn("grid shrink-0 place-items-center rounded-full font-semibold text-white", colorOf(id), size === "sm" ? "size-8 text-xs" : "size-11 text-sm")} aria-hidden>
      {group ? <Users className={size === "sm" ? "size-4" : "size-5"} /> : initials(name)}
    </span>
  );
}

const time = (ms: number) => new Date(ms).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
const dayKey = (ms: number) => new Date(ms).toDateString();
function dayLabel(ms: number) {
  const d = new Date(ms);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: d.getFullYear() === today.getFullYear() ? undefined : "numeric" });
}
function listTime(ms?: number) {
  if (!ms) return "";
  const d = new Date(ms);
  if (d.toDateString() === new Date().toDateString()) return time(ms);
  if (d.toDateString() === new Date(Date.now() - 86_400_000).toDateString()) return "Yesterday";
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

/** WhatsApp-style chat: chats on the left, the conversation on the right (one at a time on phones). */
export function ChatApp() {
  const profile = useProfile();
  if (!canChat(profile.role)) return <EmptyState icon={MessageCircle} title="Chat isn't available" description="Your role doesn't include chat." />;
  return <ChatScreen />;
}

function ChatScreen() {
  const profile = useProfile();
  const me = profile.id;
  const isAdmin = profile.role === "admin";
  const router = useRouter();
  const params = useSearchParams();
  const selectedId = params.get("c");
  const { chats, loading } = useChats();
  const directory = useLiveQuery<ChatUser & BaseRecord>(() => collection(db(), "chatUsers"), "chatUsers");
  const people = useMemo(() => new Map(directory.data.map((u) => [u.id, u as ChatUser])), [directory.data]);
  const [search, setSearch] = useState("");
  const [picking, setPicking] = useState(false);
  const [groupDialog, setGroupDialog] = useState<"new" | Chat | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Admins keep the directory in step with Users & roles.
  const synced = useRef(false);
  useEffect(() => {
    if (!isAdmin || directory.loading || synced.current) return;
    synced.current = true;
    void syncDirectory(directory.data as ChatUser[]).catch(() => undefined);
  }, [isAdmin, directory.loading, directory.data]);

  useEffect(() => {
    setOpenChat(selectedId);
    return () => setOpenChat(null);
  }, [selectedId]);

  const select = (id: string | null) => router.replace(id ? `/chat?c=${id}` : "/chat", { scroll: false });
  const selected = chats.find((c) => c.id === selectedId) ?? null;

  const visible = chats
    .filter((c) => c.type === "group" || c.last || c.id === selectedId)
    .filter((c) => !search.trim() || chatTitle(c, me, people).toLowerCase().includes(search.trim().toLowerCase()));

  const startWith = async (uid: string) => {
    try {
      const id = await openDirect(me, uid, chats);
      setPicking(false);
      setSearch("");
      select(id);
    } catch {
      setError("Couldn't start that chat. Try again.");
    }
  };

  return (
    <div className="-mx-4 -my-6 flex h-[calc(100dvh-4rem)] overflow-hidden border-line bg-surface sm:mx-0 sm:my-0 sm:h-[calc(100dvh-7rem)] sm:rounded-2xl sm:border lg:h-[calc(100dvh-8rem)]">
      {/* Chat list */}
      <section className={cn("flex w-full flex-col border-line md:w-80 md:border-r lg:w-96", selectedId && "hidden md:flex")} aria-label="Chats">
        <header className="flex h-16 shrink-0 items-center justify-between gap-2 border-b border-line px-4">
          <h1 className="text-lg font-semibold text-foreground">{picking ? "New chat" : "Chats"}</h1>
          <div className="flex items-center gap-1">
            {!picking && <NotificationsButton uid={me} />}
            {!picking && isAdmin && (
              <button type="button" onClick={() => setGroupDialog("new")} className="rounded-lg p-2 text-muted hover:bg-tint-strong hover:text-foreground" title="New group" aria-label="New group">
                <Users className="size-5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setPicking((p) => !p);
                setSearch("");
              }}
              className="rounded-lg p-2 text-muted hover:bg-tint-strong hover:text-foreground"
              title={picking ? "Back to chats" : "New chat"}
              aria-label={picking ? "Back to chats" : "New chat"}
            >
              {picking ? <X className="size-5" /> : <MessageSquarePlus className="size-5" />}
            </button>
          </div>
        </header>
        <div className="shrink-0 px-3 py-2">
          <label className="flex h-9 items-center gap-2 rounded-lg bg-tint px-3 text-sm text-muted">
            <Search className="size-4 shrink-0" aria-hidden />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={picking ? "Search people" : "Search chats"} className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-subtle" />
          </label>
        </div>
        {error && (
          <p className="mx-3 mb-2 rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300" role="alert">
            {error}
          </p>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {picking ? (
            <PeopleList people={directory.data as ChatUser[]} me={me} search={search} loading={directory.loading} onPick={startWith} />
          ) : loading ? (
            <p className="px-4 py-8 text-center text-sm text-muted">Loading chats…</p>
          ) : visible.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <MessageCircle className="mx-auto size-10 text-subtle" aria-hidden />
              <p className="mt-3 text-sm font-medium text-foreground">{search ? "No chats match" : "No chats yet"}</p>
              {!search && (
                <button type="button" onClick={() => setPicking(true)} className="mt-3 text-sm font-medium text-accent hover:underline">
                  Start a chat
                </button>
              )}
            </div>
          ) : (
            <ul>
              {visible.map((c) => {
                const title = chatTitle(c, me, people);
                const unread = isUnread(c, me);
                const last = c.last;
                const who = last ? (last.from === me ? "You: " : c.type === "group" ? `${last.fromName.split(" ")[0]}: ` : "") : "";
                return (
                  <li key={c.id}>
                    <button
                      type="button"
                      onClick={() => select(c.id)}
                      className={cn("flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-tint", c.id === selectedId && "bg-tint-strong")}
                      aria-current={c.id === selectedId ? "true" : undefined}
                    >
                      <Avatar id={otherMember(c, me) ?? c.id} name={title} group={c.type === "group"} />
                      <span className="min-w-0 flex-1 border-b border-line/0">
                        <span className="flex items-baseline justify-between gap-2">
                          <span className={cn("truncate text-sm text-foreground", unread ? "font-semibold" : "font-medium")}>{title}</span>
                          <span className={cn("shrink-0 text-xs", unread ? "font-semibold text-emerald-600" : "text-subtle")}>{listTime(last?.at)}</span>
                        </span>
                        <span className="mt-0.5 flex items-center justify-between gap-2">
                          <span className={cn("truncate text-sm", unread ? "text-foreground" : "text-muted")}>
                            {last ? (
                              <>
                                {who}
                                {last.file && <Paperclip className="mr-0.5 inline size-3.5 align-[-2px]" aria-label="File" />}
                                {last.text}
                              </>
                            ) : c.type === "group" ? (
                              `${c.members.length} members`
                            ) : (
                              "Say hello"
                            )}
                          </span>
                          {unread && <span className="size-2.5 shrink-0 rounded-full bg-emerald-500" aria-label="Unread" />}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      {/* Conversation */}
      <section className={cn("min-w-0 flex-1 flex-col bg-background", selectedId ? "flex" : "hidden md:flex")} aria-label="Conversation">
        {selected ? (
          <Conversation key={selected.id} chat={selected} people={people} onBack={() => select(null)} onInfo={() => setGroupDialog(selected)} />
        ) : selectedId && !loading ? (
          <div className="grid flex-1 place-items-center p-6 text-center text-sm text-muted">
            <div>
              <p>This chat isn&apos;t available.</p>
              <button type="button" onClick={() => select(null)} className="mt-2 font-medium text-accent hover:underline">
                Back to chats
              </button>
            </div>
          </div>
        ) : (
          <div className="grid flex-1 place-items-center p-6 text-center">
            <div className="max-w-sm">
              <span className="mx-auto grid size-16 place-items-center rounded-full bg-accent-soft text-accent">
                <MessageCircle className="size-8" aria-hidden />
              </span>
              <p className="mt-4 text-lg font-semibold text-foreground">Fyntric Chat</p>
              <p className="mt-1 text-sm text-muted">Pick a chat on the left, or start a new one. Files up to 2 MB can be shared.</p>
            </div>
          </div>
        )}
      </section>

      {groupDialog && (
        <GroupDialog
          chat={groupDialog === "new" ? null : groupDialog}
          people={directory.data as ChatUser[]}
          onClose={() => setGroupDialog(null)}
          onCreated={(id) => {
            setGroupDialog(null);
            select(id);
          }}
          onDeleted={() => {
            setGroupDialog(null);
            select(null);
          }}
        />
      )}
    </div>
  );
}

function PeopleList({ people, me, search, loading, onPick }: { people: ChatUser[]; me: string; search: string; loading: boolean; onPick: (uid: string) => void }) {
  const q = search.trim().toLowerCase();
  const list = people
    .filter((p) => p.id !== me)
    .filter((p) => !q || p.name.toLowerCase().includes(q) || roleLabel(p.role).toLowerCase().includes(q))
    .sort((a, b) => a.name.localeCompare(b.name));
  if (loading) return <p className="px-4 py-8 text-center text-sm text-muted">Loading people…</p>;
  if (!list.length) return <p className="px-4 py-8 text-center text-sm text-muted">{q ? "Nobody matches." : "Nobody else is here yet."}</p>;
  return (
    <ul>
      {list.map((p) => (
        <li key={p.id}>
          <button type="button" onClick={() => onPick(p.id)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-tint">
            <Avatar id={p.id} name={p.name} />
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium text-foreground">{p.name}</span>
              <span className="block truncate text-xs text-muted">{roleLabel(p.role)}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function useMessages(chatId: string) {
  const [state, setState] = useState<{ id: string; list: ChatMessage[] } | null>(null);
  useEffect(() => {
    return onSnapshot(
      query(collection(db(), "chats", chatId, "messages"), orderBy("createdAt"), limitToLast(300)),
      (snap) => setState({ id: chatId, list: snap.docs.map((d) => ({ id: d.id, ...d.data() }) as ChatMessage) }),
      () => setState({ id: chatId, list: [] }),
    );
  }, [chatId]);
  return state && state.id === chatId ? state.list : null;
}

function Conversation({ chat, people, onBack, onInfo }: { chat: Chat; people: Map<string, ChatUser>; onBack: () => void; onInfo: () => void }) {
  const profile = useProfile();
  const me = profile.id;
  const messages = useMessages(chat.id);
  const title = chatTitle(chat, me, people);
  const other = otherMember(chat, me);
  const subtitle =
    chat.type === "group"
      ? chat.members
          .map((m) => (m === me ? "You" : (people.get(m)?.name.split(" ")[0] ?? "")))
          .filter(Boolean)
          .join(", ")
      : other && people.get(other)
        ? roleLabel(people.get(other)!.role)
        : "";
  const bottom = useRef<HTMLDivElement>(null);
  const lastAt = chat.last?.at ?? 0;

  // Mark as read when opened and whenever a new message arrives while it's open.
  useEffect(() => {
    if (isUnread(chat, me) && document.visibilityState === "visible") void markRead(chat.id, me);
    const onVisible = () => document.visibilityState === "visible" && isUnread(chat, me) && void markRead(chat.id, me);
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [chat, me, lastAt]);

  const count = messages?.length ?? 0;
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [count]);

  // When the other person last read the chat (for ticks in direct chats).
  const theirRead = other ? (chat.reads?.[other] ?? 0) : 0;

  return (
    <>
      <header className="flex h-16 shrink-0 items-center gap-3 border-b border-line bg-surface px-3 sm:px-4">
        <button type="button" onClick={onBack} className="rounded-lg p-1.5 text-muted hover:bg-tint-strong md:hidden" aria-label="Back to chats">
          <ArrowLeft className="size-5" />
        </button>
        <button type="button" onClick={chat.type === "group" ? onInfo : undefined} className={cn("flex min-w-0 flex-1 items-center gap-3 text-left", chat.type !== "group" && "cursor-default")}>
          <Avatar id={other ?? chat.id} name={title} group={chat.type === "group"} size="sm" />
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold text-foreground">{title}</span>
            {subtitle && <span className="block truncate text-xs text-muted">{chat.type === "group" ? `${subtitle} · tap for group info` : subtitle}</span>}
          </span>
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-6">
        {messages === null ? (
          <p className="py-8 text-center text-sm text-muted">Loading messages…</p>
        ) : messages.length === 0 ? (
          <p className="mx-auto mt-6 w-fit rounded-lg bg-surface px-3 py-2 text-center text-xs text-muted shadow-sm">No messages yet. Say hello!</p>
        ) : (
          <ol className="space-y-1">
            {messages.map((m, i) => {
              const prev = messages[i - 1];
              const mine = m.from === me;
              const newDay = !prev || dayKey(prev.createdAt) !== dayKey(m.createdAt);
              const showName = chat.type === "group" && !mine && (newDay || prev?.from !== m.from);
              return (
                <Fragment key={m.id}>
                  {newDay && (
                    <li className="flex justify-center py-2">
                      <span className="rounded-lg bg-surface px-3 py-1 text-xs font-medium text-muted shadow-sm">{dayLabel(m.createdAt)}</span>
                    </li>
                  )}
                  <li className={cn("flex", mine ? "justify-end" : "justify-start", !newDay && prev?.from !== m.from && "pt-2")}>
                    <div
                      className={cn(
                        "max-w-[85%] rounded-2xl px-3 py-1.5 text-sm shadow-sm sm:max-w-[70%]",
                        mine ? "rounded-br-md bg-emerald-100 text-ink-950 dark:bg-emerald-900/60 dark:text-emerald-50" : "rounded-bl-md bg-surface text-foreground",
                      )}
                    >
                      {showName && <p className={cn("mb-0.5 text-xs font-semibold", colorOf(m.from).replace("bg-", "text-"))}>{m.fromName}</p>}
                      {m.file && <FileBubble file={m.file} />}
                      {m.text && <p className="break-words whitespace-pre-wrap">{m.text}</p>}
                      <p className="mt-0.5 flex items-center justify-end gap-1 text-[11px] leading-none opacity-60">
                        {time(m.createdAt)}
                        {mine &&
                          chat.type === "direct" &&
                          (theirRead >= m.createdAt ? <CheckCheck className="size-3.5 text-sky-600 opacity-100 dark:text-sky-400" aria-label="Read" /> : <Check className="size-3.5" aria-label="Sent" />)}
                      </p>
                    </div>
                  </li>
                </Fragment>
              );
            })}
          </ol>
        )}
        <div ref={bottom} />
      </div>

      <Composer chat={chat} />
    </>
  );
}

function FileBubble({ file }: { file: ChatFile }) {
  const [error, setError] = useState<string | null>(null);
  const open = () => {
    setError(null);
    void openChatFile(file).catch((e: Error) => setError(e.message));
  };
  return (
    <div className="mb-1">
      {isImage(file) ? <ChatImage file={file} onOpen={open} /> : (
        <button type="button" onClick={open} className="flex w-64 max-w-full items-center gap-3 rounded-xl bg-black/5 p-2.5 text-left hover:bg-black/10 dark:bg-white/10 dark:hover:bg-white/15">
          <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-white/70 text-muted dark:bg-white/10">
            <FileText className="size-5" aria-hidden />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">{file.name}</span>
            <span className="block text-xs opacity-70">{formatBytes(file.size)} · tap to open</span>
          </span>
        </button>
      )}
      {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
    </div>
  );
}

/** Image preview loaded privately (Storage checks the viewer is in the chat). */
function ChatImage({ file, onOpen }: { file: ChatFile; onOpen: () => void }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let url: string | null = null;
    let live = true;
    projectFileBlob(file.path)
      .then((b) => {
        url = URL.createObjectURL(b);
        if (live) setSrc(url);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [file.path]);
  return (
    <button type="button" onClick={onOpen} className="block overflow-hidden rounded-xl bg-black/5" aria-label={`Open ${file.name}`}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={file.name} className="max-h-72 w-auto max-w-full object-contain" />
      ) : (
        <span className="grid h-40 w-56 place-items-center text-xs text-muted">{failed ? file.name : <Loader2 className="size-5 animate-spin" aria-label="Loading" />}</span>
      )}
    </button>
  );
}

function Composer({ chat }: { chat: Chat }) {
  const profile = useProfile();
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  const pick = (f: File | undefined) => {
    setError(null);
    if (!f) return;
    if (f.size > MAX_CHAT_FILE) {
      setError(`${f.name} is ${formatBytes(f.size)}. Files can be up to 2 MB.`);
      return;
    }
    setFile(f);
    input.current?.focus();
  };

  const send = async () => {
    if (busy || (!text.trim() && !file)) return;
    setBusy(true);
    setError(null);
    try {
      await sendMessage(profile, chat, text, file, file ? setProgress : undefined);
      setText("");
      setFile(null);
      input.current?.focus();
    } catch (e) {
      setError(e instanceof Error && e.message.includes("2 MB") ? e.message : "Couldn't send. Check your connection and try again.");
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  return (
    <div className="shrink-0 border-t border-line bg-surface px-3 py-2 sm:px-4">
      {error && (
        <p className="mb-2 rounded-lg bg-red-500/10 px-3 py-1.5 text-sm text-red-700 dark:text-red-300" role="alert">
          {error}
        </p>
      )}
      {file && (
        <div className="mb-2 flex items-center gap-2 rounded-lg bg-tint px-3 py-2 text-sm">
          <Paperclip className="size-4 shrink-0 text-muted" aria-hidden />
          <span className="min-w-0 flex-1 truncate text-foreground">{file.name}</span>
          <span className="shrink-0 text-xs text-muted">{progress !== null ? `${progress}%` : formatBytes(file.size)}</span>
          {!busy && (
            <button type="button" onClick={() => setFile(null)} className="rounded p-0.5 text-subtle hover:text-foreground" aria-label="Remove file">
              <X className="size-4" />
            </button>
          )}
        </div>
      )}
      <div className="flex items-end gap-2">
        <button type="button" onClick={() => picker.current?.click()} disabled={busy} className="rounded-full p-2.5 text-muted hover:bg-tint-strong hover:text-foreground disabled:opacity-50" aria-label="Attach a file (up to 2 MB)" title="Attach a file (up to 2 MB)">
          <Paperclip className="size-5" />
        </button>
        <input
          ref={picker}
          type="file"
          className="hidden"
          onChange={(e) => {
            pick(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <textarea
          ref={input}
          value={text}
          onChange={(e) => setText(e.target.value.slice(0, MAX_CHAT_TEXT))}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia("(pointer: fine)").matches) {
              e.preventDefault();
              void send();
            }
          }}
          onPaste={(e) => {
            const f = [...e.clipboardData.files][0];
            if (f) {
              e.preventDefault();
              pick(f);
            }
          }}
          rows={1}
          placeholder="Type a message"
          aria-label="Message"
          className="max-h-32 min-h-10 flex-1 resize-none rounded-2xl border border-line bg-background px-4 py-2 text-sm text-foreground outline-none [field-sizing:content] placeholder:text-subtle focus:border-accent"
        />
        <button
          type="button"
          onClick={() => void send()}
          disabled={busy || (!text.trim() && !file)}
          className="grid size-10 shrink-0 place-items-center rounded-full bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40"
          aria-label="Send"
        >
          {busy ? <Loader2 className="size-5 animate-spin" /> : <SendHorizontal className="size-5" />}
        </button>
      </div>
    </div>
  );
}

const PUSH_HELP: Record<PushState, string> = {
  on: "Notifications are on for this device. You'll get them even when the app is closed.",
  off: "Turn on notifications to hear about new messages even when the app is closed.",
  denied: "Notifications are blocked for this site. Allow them in your browser's site settings, then try again.",
  "needs-install": "On iPhone and iPad, notifications work in the installed app: tap Share, then Add to Home Screen, open Fyntric ERP from there, and turn them on.",
  unsupported: "This browser can't show notifications when the app is closed. You'll still see a popup while the app is open.",
  "not-configured": "Notifications when the app is closed aren't set up on the server yet. You'll still see a popup while the app is open.",
};

function NotificationsButton({ uid }: { uid: string }) {
  const [state, setState] = useState<PushState | null>(null);
  const [help, setHelp] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void pushState()
      .catch(() => "unsupported" as PushState)
      .then((s) => live && setState(s));
    return () => {
      live = false;
    };
  }, []);
  if (!state) return null;
  const on = state === "on";
  const toggle = async () => {
    setBusy(true);
    try {
      setState(await (on ? disablePush(uid) : enablePush(uid)));
    } catch {
      setHelp(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button
        type="button"
        onClick={() => setHelp(true)}
        className={cn("rounded-lg p-2 hover:bg-tint-strong", on ? "text-emerald-600" : "text-muted hover:text-foreground")}
        title={on ? "Notifications on" : "Notifications"}
        aria-label={on ? "Notifications on" : "Turn on notifications"}
      >
        {on ? <Bell className="size-5" /> : <BellOff className="size-5" />}
      </button>
      <Modal
        open={help}
        title="Chat notifications"
        onClose={() => setHelp(false)}
        footer={
          state === "on" || state === "off" ? (
            <button type="button" disabled={busy} onClick={() => void toggle()} className={cn("h-10 rounded-lg px-4 text-sm font-medium text-white disabled:opacity-50", on ? "bg-slate-600 hover:bg-slate-700" : "bg-emerald-600 hover:bg-emerald-700")}>
              {busy ? "Please wait…" : on ? "Turn off on this device" : "Turn on notifications"}
            </button>
          ) : undefined
        }
      >
        <div className="space-y-3 text-sm text-muted">
          <p className="text-foreground">{PUSH_HELP[state]}</p>
          <p>While the app is open, a popup with a chime appears on any page when a message arrives, and the Chat menu shows how many chats are unread.</p>
          <p>Notifications are set per device: turn them on separately on your phone and your computer.</p>
        </div>
      </Modal>
    </>
  );
}
