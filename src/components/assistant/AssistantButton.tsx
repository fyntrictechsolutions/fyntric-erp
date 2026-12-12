"use client";

import { Check, Loader2, Mic, Plus, Send, Sparkles, Square, Volume2, VolumeX, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useProfile } from "@/components/auth/AuthProvider";
import { Button } from "@/components/ui/Button";
import { inputClasses } from "@/components/ui/fieldStyles";
import { cn } from "@/lib/cn";
import { firebaseAuth } from "@/lib/firebase";

/**
 * The voice assistant: a mic button at the bottom right for people an admin turned it on for (Users & roles).
 * Press the mic, speak, press stop: what was said goes to Claude (/api/assistant), which looks things up and
 * does the work in the ERP as this person. Changes wait for Confirm. Replies can be read aloud.
 */

interface PendingAction {
  id: string;
  name: string;
  title: string;
  input: Record<string, unknown>;
}

interface Line {
  from: "me" | "assistant" | "error";
  text: string;
  pending?: PendingAction[];
  /** Set once Confirm or Cancel was pressed on this line's actions. */
  answered?: "confirmed" | "cancelled";
}

type ApiMessage = Record<string, unknown>;

// The browser's own speech recognition (Chrome, Edge, Android, Safari). Not in TypeScript's DOM types.
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}

function recognitionClass(): (new () => Recognition) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const SPEAK_KEY = "assistant:speak";

/** "projectId" -> "Project", "dueDate" -> "Due date". */
function label(key: string) {
  const words = key.replace(/Id$/, "").replace(/([A-Z])/g, " $1").toLowerCase().trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function show(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) return value.map((v) => (typeof v === "object" && v ? String((v as { name?: unknown }).name ?? JSON.stringify(v)) : String(v))).join(", ");
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

export function AssistantButton() {
  const profile = useProfile();
  const [open, setOpen] = useState(false);
  if (!profile.voiceAssistant) return null;
  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="print:hidden fixed right-4 bottom-4 z-50 grid size-14 place-items-center rounded-full bg-brand-600 text-white shadow-lg ring-4 ring-brand-500/20 transition hover:bg-brand-700 sm:right-6 sm:bottom-6"
          aria-label="Open the assistant"
          title="Assistant"
        >
          <Mic className="size-6" />
        </button>
      )}
      {open && <AssistantPanel onClose={() => setOpen(false)} />}
    </>
  );
}

function AssistantPanel({ onClose }: { onClose: () => void }) {
  const profile = useProfile();
  const [lines, setLines] = useState<Line[]>([]);
  const [history, setHistory] = useState<ApiMessage[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState("");
  const [speak, setSpeak] = useState(() => typeof window !== "undefined" && window.localStorage.getItem(SPEAK_KEY) !== "off");
  const recognition = useRef<Recognition | null>(null);
  const finalText = useRef("");
  const sendOnEnd = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  const canListen = Boolean(recognitionClass());

  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: "smooth" });
  }, [lines, busy, heard]);

  useEffect(() => () => {
    recognition.current?.abort();
    if (typeof window !== "undefined") window.speechSynthesis?.cancel();
  }, []);

  const say = useCallback(
    (reply: string) => {
      if (!speak || !reply || typeof window === "undefined" || !window.speechSynthesis) return;
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(reply);
      u.lang = "en-IN";
      window.speechSynthesis.speak(u);
    },
    [speak],
  );

  const call = useCallback(
    async (payload: { input?: string; decisions?: Record<string, boolean> }) => {
      setBusy(true);
      try {
        const token = await firebaseAuth().currentUser?.getIdToken();
        const res = await fetch("/api/assistant", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token ?? ""}` },
          body: JSON.stringify({ messages: history, ...payload }),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string; messages?: ApiMessage[]; reply?: string; pending?: PendingAction[] };
        if (!res.ok || !data.messages) throw new Error(data.error || "The assistant couldn't answer. Try again.");
        setHistory(data.messages);
        const pending = data.pending ?? [];
        const reply = data.reply || (pending.length ? "Please confirm:" : "Done.");
        setLines((l) => [...l, { from: "assistant", text: reply, pending: pending.length ? pending : undefined }]);
        say(pending.length ? `${reply} Please confirm.` : reply);
      } catch (e) {
        setLines((l) => [...l, { from: "error", text: e instanceof Error ? e.message : "Something went wrong." }]);
      } finally {
        setBusy(false);
      }
    },
    [history, say],
  );

  const ask = (input: string) => {
    const t = input.trim();
    if (!t || busy) return;
    setLines((l) => [...l.map((x) => (x.pending && !x.answered ? { ...x, answered: "cancelled" as const } : x)), { from: "me", text: t }]);
    setText("");
    void call({ input: t });
  };

  const answer = (index: number, confirmed: boolean) => {
    const line = lines[index];
    if (!line?.pending || line.answered || busy) return;
    setLines((l) => l.map((x, i) => (i === index ? { ...x, answered: confirmed ? "confirmed" : "cancelled" } : x)));
    void call({ decisions: Object.fromEntries(line.pending.map((p) => [p.id, confirmed])) });
  };

  const startListening = () => {
    const Rec = recognitionClass();
    if (!Rec || busy) return;
    window.speechSynthesis?.cancel();
    const r = new Rec();
    r.lang = "en-IN";
    r.continuous = true;
    r.interimResults = true;
    finalText.current = "";
    sendOnEnd.current = false;
    r.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const piece = e.results[i][0]?.transcript ?? "";
        if (e.results[i].isFinal) finalText.current += piece;
        else interim += piece;
      }
      setHeard((finalText.current + " " + interim).trim());
    };
    r.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        setLines((l) => [...l, { from: "error", text: "The browser blocked the microphone. Allow it for this site, or type instead." }]);
      }
    };
    r.onend = () => {
      setListening(false);
      const said = finalText.current.trim();
      setHeard("");
      if (sendOnEnd.current && said) ask(said);
    };
    recognition.current = r;
    r.start();
    setListening(true);
  };

  const stopListening = () => {
    sendOnEnd.current = true;
    recognition.current?.stop();
  };

  const toggleSpeak = () => {
    const next = !speak;
    setSpeak(next);
    window.localStorage.setItem(SPEAK_KEY, next ? "on" : "off");
    if (!next) window.speechSynthesis?.cancel();
  };

  const reset = () => {
    recognition.current?.abort();
    window.speechSynthesis?.cancel();
    setLines([]);
    setHistory([]);
  };

  return (
    <div
      role="dialog"
      aria-label="Assistant"
      className="print:hidden fixed right-2 bottom-2 z-50 flex h-[min(38rem,calc(100dvh-1rem))] w-[min(25rem,calc(100vw-1rem))] flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl sm:right-6 sm:bottom-6"
    >
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        <Sparkles className="size-4 text-brand-600" />
        <p className="flex-1 font-display text-sm font-semibold text-foreground">Assistant</p>
        <button type="button" onClick={toggleSpeak} className="rounded-lg p-1.5 text-muted hover:bg-tint-strong" aria-label={speak ? "Stop reading replies aloud" : "Read replies aloud"} title={speak ? "Replies are read aloud" : "Replies are silent"}>
          {speak ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
        </button>
        <button type="button" onClick={reset} className="rounded-lg p-1.5 text-muted hover:bg-tint-strong" aria-label="New conversation" title="New conversation">
          <Plus className="size-4" />
        </button>
        <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-muted hover:bg-tint-strong" aria-label="Close the assistant">
          <X className="size-4" />
        </button>
      </div>

      <div ref={list} className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
        {lines.length === 0 && (
          <div className="space-y-3 pt-4 text-center">
            <p className="text-sm text-foreground">Hi {profile.displayName.split(" ")[0]}, press the mic and tell me what you need.</p>
            <div className="flex flex-wrap justify-center gap-2">
              {["What's on my plate today?", "Check me in", "Any unread chats?", "Which invoices are overdue?"].map((q) => (
                <button key={q} type="button" onClick={() => ask(q)} className="rounded-full border border-line px-3 py-1 text-xs text-muted hover:bg-tint-strong hover:text-foreground">
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}
        {lines.map((line, i) => (
          <div key={i} className={cn("flex", line.from === "me" ? "justify-end" : "justify-start")}>
            <div
              className={cn(
                "max-w-[85%] rounded-2xl px-3.5 py-2 text-sm whitespace-pre-wrap",
                line.from === "me" && "rounded-br-sm bg-brand-600 text-white",
                line.from === "assistant" && "rounded-bl-sm bg-tint-strong text-foreground",
                line.from === "error" && "bg-red-500/10 text-red-700 dark:text-red-300",
              )}
            >
              {line.text}
              {line.pending && (
                <div className="mt-2 space-y-2">
                  {line.pending.map((p) => (
                    <div key={p.id} className="rounded-xl border border-line bg-surface p-2.5 text-xs">
                      <p className="mb-1 font-semibold text-foreground">{p.title}</p>
                      <dl className="space-y-0.5 text-muted">
                        {Object.entries(p.input)
                          .filter(([, v]) => v !== undefined && v !== null && v !== "")
                          .slice(0, 10)
                          .map(([k, v]) => (
                            <div key={k} className="flex gap-2">
                              <dt className="shrink-0">{label(k)}:</dt>
                              <dd className="min-w-0 break-words text-foreground">{show(v)}</dd>
                            </div>
                          ))}
                      </dl>
                    </div>
                  ))}
                  {line.answered ? (
                    <p className="text-xs text-muted">{line.answered === "confirmed" ? "Confirmed" : "Cancelled"}</p>
                  ) : (
                    <div className="flex gap-2">
                      <Button size="sm" onClick={() => answer(i, true)} disabled={busy}>
                        <Check className="size-3.5" /> Confirm
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => answer(i, false)} disabled={busy}>
                        Cancel
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        ))}
        {heard && (
          <div className="flex justify-end">
            <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-brand-600/60 px-3.5 py-2 text-sm text-white italic">{heard}</div>
          </div>
        )}
        {busy && (
          <div className="flex items-center gap-2 text-xs text-muted">
            <Loader2 className="size-3.5 animate-spin" /> Working on it…
          </div>
        )}
      </div>

      <div className="border-t border-line p-3">
        <div className="flex items-center gap-2">
          {canListen && (
            <button
              type="button"
              onClick={listening ? stopListening : startListening}
              disabled={busy && !listening}
              className={cn(
                "grid size-11 shrink-0 place-items-center rounded-full text-white transition disabled:opacity-50",
                listening ? "animate-pulse bg-red-600 hover:bg-red-700" : "bg-brand-600 hover:bg-brand-700",
              )}
              aria-label={listening ? "Stop and send" : "Start speaking"}
              title={listening ? "Stop and send" : "Speak"}
            >
              {listening ? <Square className="size-4 fill-current" /> : <Mic className="size-5" />}
            </button>
          )}
          <form
            className="flex flex-1 gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              ask(text);
            }}
          >
            <input className={cn(inputClasses, "flex-1")} placeholder={listening ? "Listening…" : canListen ? "Or type here" : "Type your request"} value={text} onChange={(e) => setText(e.target.value)} disabled={listening} aria-label="Message to the assistant" />
            <Button type="submit" size="md" variant="secondary" disabled={busy || listening || !text.trim()} aria-label="Send">
              <Send className="size-4" />
            </Button>
          </form>
        </div>
        {listening && <p className="mt-2 text-center text-xs text-muted">Listening… press the red button when you&apos;re done.</p>}
        {!canListen && <p className="mt-2 text-xs text-muted">This browser can&apos;t take voice input. Chrome or Edge can.</p>}
      </div>
    </div>
  );
}
