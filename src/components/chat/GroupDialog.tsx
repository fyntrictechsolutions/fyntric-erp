"use client";

import { Search } from "lucide-react";
import { useState } from "react";
import { useProfile } from "@/components/auth/AuthProvider";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { createGroup, deleteGroup, roleLabel, updateGroup, type Chat, type ChatUser } from "@/lib/chat";

/** New group (admins), or a group's info: admins rename it, change members or delete it; members see who's in it. */
export function GroupDialog({
  chat,
  people,
  onClose,
  onCreated,
  onDeleted,
}: {
  chat: Chat | null;
  people: ChatUser[];
  onClose: () => void;
  onCreated: (id: string) => void;
  onDeleted: () => void;
}) {
  const profile = useProfile();
  const me = profile.id;
  const isAdmin = profile.role === "admin";
  const editable = isAdmin;
  const [name, setName] = useState(chat?.name ?? "");
  const [members, setMembers] = useState<Set<string>>(new Set(chat?.members ?? [me]));
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const byId = new Map(people.map((p) => [p.id, p]));

  const q = search.trim().toLowerCase();
  const list = (editable ? people : people.filter((p) => members.has(p.id)))
    .filter((p) => !q || p.name.toLowerCase().includes(q))
    .sort((a, b) => Number(b.id === me) - Number(a.id === me) || a.name.localeCompare(b.name));
  // Members who have left the directory (disabled, or moved to Investor or Viewer).
  const gone = chat ? chat.members.filter((m) => !byId.has(m)) : [];

  const toggle = (id: string) =>
    setMembers((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const save = async () => {
    if (!name.trim()) return setError("Give the group a name.");
    if (members.size < 2) return setError("Add at least one other member.");
    setBusy(true);
    setError(null);
    try {
      if (chat) {
        await updateGroup(chat, name, [...members]);
        onClose();
      } else onCreated(await createGroup(profile, name, [...members]));
    } catch {
      setError("Couldn't save the group. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!chat || !window.confirm(`Delete the group "${chat.name}"? All its messages and files are deleted for everyone.`)) return;
    setBusy(true);
    try {
      await deleteGroup(chat);
      onDeleted();
    } catch {
      setError("Couldn't delete the group.");
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title={chat ? (editable ? "Group settings" : "Group info") : "New group"}
      onClose={onClose}
      footer={
        editable ? (
          <div className="flex w-full items-center justify-between gap-2">
            {chat ? (
              <Button variant="ghost" onClick={() => void remove()} disabled={busy} className="text-red-600 hover:text-red-700">
                Delete group
              </Button>
            ) : (
              <span />
            )}
            <div className="flex gap-2">
              <Button variant="secondary" onClick={onClose}>
                Cancel
              </Button>
              <Button onClick={() => void save()} disabled={busy}>
                {busy ? "Saving…" : chat ? "Save" : "Create group"}
              </Button>
            </div>
          </div>
        ) : undefined
      }
    >
      <div className="space-y-4">
        {editable ? (
          <label className="block">
            <span className="text-sm font-medium text-foreground">Group name</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value.slice(0, 80))}
              placeholder="e.g. Delivery team"
              className="mt-1 h-10 w-full rounded-lg border border-line bg-background px-3 text-sm text-foreground outline-none focus:border-accent"
              autoFocus={!chat}
            />
          </label>
        ) : (
          <p className="text-lg font-semibold text-foreground">{chat?.name}</p>
        )}
        <div>
          <p className="mb-2 text-sm font-medium text-foreground">
            Members <span className="font-normal text-muted">({members.size})</span>
          </p>
          {editable && (
            <label className="mb-2 flex h-9 items-center gap-2 rounded-lg bg-tint px-3 text-sm text-muted">
              <Search className="size-4 shrink-0" aria-hidden />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search people" className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-subtle" />
            </label>
          )}
          <ul className="divide-y divide-line rounded-lg border border-line">
            {list.map((p) => (
              <li key={p.id}>
                <label className={editable ? "flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-tint" : "flex items-center gap-3 px-3 py-2"}>
                  {editable && <input type="checkbox" checked={members.has(p.id)} onChange={() => toggle(p.id)} className="size-4 accent-emerald-600" />}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-foreground">
                      {p.name}
                      {p.id === me && " (you)"}
                    </span>
                    <span className="block text-xs text-muted">{roleLabel(p.role)}</span>
                  </span>
                </label>
              </li>
            ))}
            {gone.map((id) => (
              <li key={id} className="flex items-center gap-3 px-3 py-2 text-sm text-muted">
                {editable && <input type="checkbox" checked={members.has(id)} onChange={() => toggle(id)} className="size-4 accent-emerald-600" />}
                Former member (no chat access now)
              </li>
            ))}
          </ul>
          {editable && members.has(me) === false && <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">You&apos;ll leave the group and won&apos;t see it any more.</p>}
        </div>
        {!editable && <p className="text-xs text-muted">Only admins create groups and change who&apos;s in them.</p>}
        {error && (
          <p className="text-sm text-red-600" role="alert">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
