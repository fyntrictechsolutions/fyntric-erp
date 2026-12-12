import { directId, MAX_CHAT_TEXT } from "@/lib/chat";
import { newId, type Data } from "./firestore";
import { has, ifAllowed, need, str, when, type Tool, type ToolContext } from "./toolkit";

/**
 * The ERP's Chat, as the person using Claude: only the chats they're a member of (firestore.rules refuse
 * anything else). Reading here doesn't mark messages read in the app. A message sent here is the person's own
 * message, the same as typing it in Chat, with the same push notification.
 */

type Row = Data & { id: string };

async function directory(ctx: ToolContext): Promise<Map<string, string>> {
  const people = (await ifAllowed(() => ctx.fs.list("chatUsers"))) ?? [];
  return new Map(people.map((p) => [p.id, String(p.name ?? "Unnamed")]));
}

const myChats = (ctx: ToolContext) => ctx.fs.list("chats", { where: [["members", "array-contains", ctx.actor.uid]] });

function titleOf(chat: Row, me: string, names: Map<string, string>): string {
  if (chat.type === "group") return String(chat.name || "Group");
  const other = (chat.members as string[]).find((m) => m !== me) ?? me;
  return names.get(other) ?? "Former member";
}

function unread(chat: Row, me: string): boolean {
  const last = chat.last as Data | null | undefined;
  const reads = (chat.reads ?? {}) as Record<string, number>;
  return Boolean(last && last.from !== me && Number(last.at) > Number(reads[me] ?? 0));
}

/** A chat by id, by group name or by the other person's name (a unique match). */
async function findChat(ctx: ToolContext, ref: string, names: Map<string, string>): Promise<Row> {
  const chats = await myChats(ctx);
  const byId = chats.find((c) => c.id === ref);
  if (byId) return byId;
  const q = ref.toLowerCase();
  const found = chats.filter((c) => titleOf(c, ctx.actor.uid, names).toLowerCase().includes(q));
  if (found.length === 1) return found[0];
  if (!found.length) throw new Error(`None of your chats matches "${ref}". Use list_my_chats.`);
  throw new Error(`More than one chat matches "${ref}": ${found.map((c) => titleOf(c, ctx.actor.uid, names)).join(", ")}. Ask which one, then pass its id.`);
}

/** Someone in the chat directory, by name (a unique match). */
function findPerson(names: Map<string, string>, me: string, name: string): string {
  const q = name.toLowerCase();
  const found = [...names].filter(([id, n]) => id !== me && n.toLowerCase().includes(q));
  if (found.length === 1) return found[0][0];
  if (!found.length) throw new Error(`Nobody in Chat matches "${name}".`);
  throw new Error(`More than one person matches "${name}": ${found.map(([, n]) => n).join(", ")}. Ask which one.`);
}

export const CHAT_TOOLS: Tool[] = [
  {
    name: "list_my_chats",
    title: "List my chats",
    description: "The person's own chats in the ERP's Chat (direct chats and groups they're in), newest first, with the last message and whether it's unread. Nobody else's chats can be seen.",
    inputSchema: { type: "object", properties: { unreadOnly: { type: "boolean", default: false } } },
    annotations: { readOnlyHint: true },
    run: async (args, ctx) => {
      const me = ctx.actor.uid;
      const names = await directory(ctx);
      const chats = (await myChats(ctx))
        .filter((c) => !args.unreadOnly || unread(c, me))
        .sort((a, b) => Number(b.updatedAt ?? 0) - Number(a.updatedAt ?? 0));
      return {
        count: chats.length,
        unread: chats.filter((c) => unread(c, me)).length,
        chats: chats.slice(0, 50).map((c) => {
          const last = c.last as Data | null | undefined;
          return {
            id: c.id,
            title: titleOf(c, me, names),
            type: c.type,
            members: c.type === "group" ? (c.members as string[]).length : undefined,
            unread: unread(c, me),
            last: last ? { from: last.from === me ? "me" : last.fromName, text: last.text, at: when(last.at) } : null,
          };
        }),
        link: `${ctx.origin}/chat`,
      };
    },
  },
  {
    name: "read_chat",
    title: "Read a chat",
    description: "Messages of one of the person's chats, oldest first (the latest ones by default). Give the chat id from list_my_chats, or the other person's name or the group's name. It doesn't mark them read in the app.",
    inputSchema: {
      type: "object",
      properties: {
        chat: { type: "string", description: "Chat id, person's name or group name" },
        limit: { type: "integer", minimum: 1, maximum: 200, default: 40 },
        since: { type: "string", description: "Only messages from this date (YYYY-MM-DD) on" },
      },
      required: ["chat"],
    },
    annotations: { readOnlyHint: true },
    run: async (args, ctx) => {
      const me = ctx.actor.uid;
      const names = await directory(ctx);
      const chat = await findChat(ctx, need(args, "chat"), names);
      const since = str(args.since) ? Date.parse(`${str(args.since)}T00:00:00+05:30`) : 0;
      const msgs = (await ctx.fs.list("messages", { parent: `chats/${chat.id}`, ...(since ? { where: [["createdAt", ">=", since]] } : {}) }))
        .sort((a, b) => Number(a.createdAt) - Number(b.createdAt))
        .slice(-(Number(args.limit) || 40));
      return {
        chat: { id: chat.id, title: titleOf(chat, me, names), type: chat.type },
        messages: msgs.map((m) => {
          const file = m.file as Data | undefined;
          return { from: m.from === me ? "me" : m.fromName, text: m.text || null, file: file ? { name: file.name, size: file.size } : null, at: when(m.createdAt) };
        }),
        link: `${ctx.origin}/chat`,
      };
    },
  },
  {
    name: "send_chat_message",
    title: "Send a chat message",
    description:
      "Sends a text message as the person, in one of their chats or as a direct message to a colleague (by name; a new direct chat is started if needed). Others get it like any chat message, with a notification. Always show the person the exact text and who it goes to, and send only after they say so.",
    inputSchema: {
      type: "object",
      properties: {
        chat: { type: "string", description: "Chat id, or a group's name" },
        to: { type: "string", description: "Or: a colleague's name, for a direct message" },
        text: { type: "string", maxLength: MAX_CHAT_TEXT },
      },
      required: ["text"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: async (args, ctx) => {
      const me = ctx.actor.uid;
      const text = need(args, "text").slice(0, MAX_CHAT_TEXT);
      if (has(args, "chat") === has(args, "to")) throw new Error("Give either chat (an existing chat) or to (a person's name), not both.");
      const names = await directory(ctx);
      let chatId: string;
      const writes = [];
      const now = Date.now();
      if (str(args.chat)) {
        chatId = (await findChat(ctx, str(args.chat), names)).id;
      } else {
        const other = findPerson(names, me, str(args.to));
        chatId = directId(me, other);
        // As openDirect: start the direct chat the first time.
        if (!(await ifAllowed(() => ctx.fs.get(`chats/${chatId}`)))) {
          // Saved on its own first: the message rules look the chat up as it stands before the write.
          await ctx.fs.commit([ctx.fs.create(`chats/${chatId}`, { type: "direct", members: [me, other].sort(), createdBy: me, createdAt: now, updatedAt: now, last: null, reads: {} })]);
        }
      }
      const msgId = newId();
      const fromName = ctx.actor.displayName || ctx.actor.email || "Someone";
      writes.push(ctx.fs.create(`chats/${chatId}/messages/${msgId}`, { from: me, fromName, text, createdAt: now }));
      // Only "last", "updatedAt" and this person's own entry in "reads" may change (firestore.rules).
      const preview = ctx.fs.patch(`chats/${chatId}`, { last: { text, from: me, fromName, at: now }, updatedAt: now, reads: { [me]: now } }) as { updateMask: { fieldPaths: string[] } };
      preview.updateMask.fieldPaths = ["last", "updatedAt", `reads.\`${me}\``];
      writes.push(preview);
      await ctx.fs.commit(writes);
      // Push notifications to the others, as the app does after sending (best-effort).
      await fetch(`${ctx.origin}/api/chat-push`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${ctx.idToken}` },
        body: JSON.stringify({ chatId, messageId: msgId }),
      }).catch(() => undefined);
      const chat = await ctx.fs.get(`chats/${chatId}`);
      return { sent: text, to: chat ? titleOf(chat, me, names) : chatId, chatId, link: `${ctx.origin}/chat` };
    },
  },
];
