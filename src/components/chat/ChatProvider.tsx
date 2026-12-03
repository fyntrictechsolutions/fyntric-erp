"use client";

import { collection, onSnapshot, query, where } from "firebase/firestore";
import { MessageCircle, Users, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useProfile } from "@/components/auth/AuthProvider";
import { canChat, fromChatDoc, isUnread, syncOwnEntry, type Chat } from "@/lib/chat";
import { db } from "@/lib/firebase";
import { pushIsOn, showLocalNotification } from "@/lib/push";

interface ChatState {
  chats: Chat[];
  loading: boolean;
  unread: number;
}

/** The chat on screen right now (set by the Chat page), so it doesn't pop up a notice for itself. */
let openChatId: string | null = null;
export function setOpenChat(id: string | null) {
  openChatId = id;
}

const ChatContext = createContext<ChatState>({ chats: [], loading: false, unread: 0 });

export const useChats = () => useContext(ChatContext);

interface Toast {
  id: string;
  chatId: string;
  title: string;
  body: string;
  group: boolean;
}

/** A short two-note chime, made in the browser (no sound file). Browsers allow it once the person has clicked on the page. */
function chime() {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    [880, 1320].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      osc.type = "sine";
      const t = ctx.currentTime + i * 0.12;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.15, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.3);
    });
    setTimeout(() => void ctx.close(), 800);
  } catch {
    // No sound available.
  }
}

/**
 * Keeps the signed-in person's chats live for the whole app: the Chat menu badge, a popup (with a chime)
 * when a message arrives on any page, and a system notification when the tab is in the background.
 */
export function ChatProvider({ children }: { children: React.ReactNode }) {
  const profile = useProfile();
  const allowed = canChat(profile.role);
  const me = profile.id;
  const router = useRouter();

  const [result, setResult] = useState<{ uid: string; chats: Chat[] } | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seen = useRef<Map<string, number> | null>(null);

  // Keep my directory entry current, so others can find me.
  useEffect(() => {
    if (allowed) void syncOwnEntry(profile).catch(() => undefined);
  }, [allowed, profile]);

  useEffect(() => {
    if (!allowed) return;
    seen.current = null;
    return onSnapshot(
      query(collection(db(), "chats"), where("members", "array-contains", me)),
      (snap) => {
        const chats = snap.docs.map((d) => fromChatDoc(d.id, d.data())).sort((a, b) => (b.last?.at ?? b.updatedAt ?? 0) - (a.last?.at ?? a.updatedAt ?? 0));
        setResult({ uid: me, chats });
        const prev = seen.current;
        seen.current = new Map(chats.map((c) => [c.id, c.last?.at ?? 0]));
        if (!prev) return; // First load: nothing is "new".
        for (const c of chats) {
          const last = c.last;
          if (!last || last.from === me || last.at <= (prev.get(c.id) ?? 0)) continue;
          const visible = document.visibilityState === "visible";
          if (visible && openChatId === c.id) continue; // Already looking at it.
          const group = c.type === "group";
          const title = group ? `${last.fromName} · ${c.name || "Group"}` : last.fromName;
          const body = last.file ? `📎 ${last.text}` : last.text;
          if (visible) {
            const id = `${c.id}-${last.at}`;
            setToasts((t) => [...t.filter((x) => x.chatId !== c.id), { id, chatId: c.id, title, body, group }].slice(-3));
            setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 7000);
            chime();
          } else {
            // In the background: the service worker shows push notifications; without push, the page shows one itself.
            void pushIsOn().then((on) => {
              if (!on) void showLocalNotification(title, body, `/chat?c=${c.id}`, `chat-${c.id}`);
            });
          }
        }
      },
      () => setResult({ uid: me, chats: [] }),
    );
  }, [allowed, me]);

  // A tapped notification asks an open window to show that chat.
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === "open" && typeof e.data.url === "string") router.push(new URL(e.data.url).pathname + new URL(e.data.url).search);
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onMessage);
  }, [router]);

  const value = useMemo<ChatState>(() => {
    const chats = result && result.uid === me ? result.chats : [];
    return { chats, loading: allowed && !result, unread: chats.filter((c) => isUnread(c, me)).length };
  }, [result, me, allowed]);

  return (
    <ChatContext.Provider value={value}>
      {children}
      {toasts.length > 0 && (
        <div className="print:hidden fixed right-4 bottom-4 z-[60] flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-2" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className="flex animate-fade-up items-start gap-3 rounded-xl border border-line bg-surface p-3 shadow-xl">
              <button
                type="button"
                onClick={() => {
                  setToasts((x) => x.filter((y) => y.id !== t.id));
                  router.push(`/chat?c=${t.chatId}`);
                }}
                className="flex min-w-0 flex-1 items-start gap-3 text-left"
              >
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-accent-soft text-accent">
                  {t.group ? <Users className="size-4" aria-hidden /> : <MessageCircle className="size-4" aria-hidden />}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold text-foreground">{t.title}</span>
                  <span className="line-clamp-2 text-sm break-words text-muted">{t.body}</span>
                </span>
              </button>
              <button type="button" onClick={() => setToasts((x) => x.filter((y) => y.id !== t.id))} className="rounded p-1 text-subtle hover:text-foreground" aria-label="Dismiss">
                <X className="size-4" />
              </button>
            </div>
          ))}
        </div>
      )}
    </ChatContext.Provider>
  );
}
