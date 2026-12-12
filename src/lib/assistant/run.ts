import Anthropic from "@anthropic-ai/sdk";
import type { BetaContentBlock, BetaMessageParam, BetaTextBlockParam, BetaTool, BetaToolResultBlockParam, BetaToolUseBlock } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { TIME_ZONE } from "@/lib/mcp/config";
import { FirestoreError } from "@/lib/mcp/firestore";
import { INSTRUCTIONS } from "@/lib/mcp/rpc";
import { TOOLS, TOOLS_BY_NAME, type ToolContext } from "@/lib/mcp/tools";

/**
 * The in-app assistant (the mic button): Claude, through Anthropic's API, using the same tools as the Claude
 * connector (src/lib/mcp/tools*.ts). Each tool runs as the signed-in person, so firestore.rules decide.
 *
 * Stateless: the browser keeps the conversation and sends it back each time. Claude may look things up on its
 * own, but a tool that changes anything stops the turn and waits for the person to press Confirm.
 */

/** Sonnet 5.5 by default: good with many tools, half Opus's price. Change with ASSISTANT_MODEL in Vercel. */
export const assistantModel = () => process.env.ASSISTANT_MODEL || "claude-sonnet-5-5";

/** Tools that need a file sent as base64 can't be used by voice. */
const VOICE_TOOLS = TOOLS.filter((t) => !("contentBase64" in ((t.inputSchema.properties as Record<string, unknown>) ?? {})) || t.name === "mark_document_accepted");

const changes = (name: string) => TOOLS_BY_NAME.get(name)?.annotations.readOnlyHint !== true;

// Tool definitions never change between requests, so they're cached (the last tool carries the breakpoint).
const TOOL_DEFS: BetaTool[] = VOICE_TOOLS.map((t, i) => ({
  name: t.name,
  description: t.description,
  input_schema: t.inputSchema as BetaTool["input_schema"],
  ...(i === VOICE_TOOLS.length - 1 ? { cache_control: { type: "ephemeral" as const } } : {}),
}));

const SYSTEM = `You are the Fyntric ERP assistant, built into the company's ERP app. People mostly speak to you (their speech is turned into text, so expect small transcription mistakes in names and numbers) and your reply may be read aloud.
Reply in short, plain sentences: no tables, no markdown headings, at most a short list. Give the answer first. Say amounts as rupees.
Use the tools to look things up and to do what's asked. When more than one record fits, ask which one. For anything that changes data, call the tool directly: the app shows the person a Confirm button before it runs, so don't ask "shall I go ahead?" in words first. If they decline, accept it and don't try again unless asked.
Never invent ids, amounts or dates. If something needed is missing (for example the amount of a payment), ask for it.

${INSTRUCTIONS}`;

let client: Anthropic | null = null;
const api = () => (client ??= new Anthropic());

export interface PendingAction {
  id: string;
  name: string;
  title: string;
  input: Record<string, unknown>;
}

export interface TurnResult {
  messages: BetaMessageParam[];
  /** What Claude said this turn (the last text). */
  reply: string;
  /** Changes waiting for the person's Confirm, if any. */
  pending: PendingAction[];
  usage: { input: number; cachedInput: number; output: number };
}

async function runTool(block: BetaToolUseBlock, ctx: ToolContext): Promise<BetaToolResultBlockParam> {
  const tool = TOOLS_BY_NAME.get(block.name);
  if (!tool) return { type: "tool_result", tool_use_id: block.id, is_error: true, content: `Unknown tool ${block.name}.` };
  try {
    const result = await tool.run((block.input ?? {}) as Record<string, unknown>, ctx);
    return { type: "tool_result", tool_use_id: block.id, content: JSON.stringify(result) };
  } catch (e) {
    const message = e instanceof FirestoreError || e instanceof Error ? e.message : "Something went wrong.";
    return { type: "tool_result", tool_use_id: block.id, is_error: true, content: message };
  }
}

const toolUses = (content: BetaContentBlock[] | unknown) =>
  (Array.isArray(content) ? content : []).filter((b): b is BetaToolUseBlock => (b as { type?: string }).type === "tool_use");

const lastText = (content: BetaContentBlock[]) =>
  content
    .filter((b) => b.type === "text")
    .map((b) => (b as { text: string }).text)
    .join("\n")
    .trim();

function now(): string {
  return new Intl.DateTimeFormat("en-IN", { timeZone: TIME_ZONE, weekday: "long", year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date());
}

/**
 * Continues the conversation. Either `input` (what the person said) or `decisions` (Confirm / Cancel for each
 * waiting change, by tool-use id) is given. Runs Claude and the read-only tools until Claude answers or wants
 * to change something.
 */
export async function continueTurn(
  history: BetaMessageParam[],
  step: { input?: string; decisions?: Record<string, boolean> },
  ctx: ToolContext,
): Promise<TurnResult> {
  const messages = [...history];
  const usage = { input: 0, cachedInput: 0, output: 0 };

  if (step.decisions) {
    const last = messages.at(-1);
    const calls = last?.role === "assistant" ? toolUses(last.content) : [];
    if (!calls.length) throw new Error("Nothing is waiting for confirmation.");
    const results: BetaToolResultBlockParam[] = [];
    for (const call of calls) {
      if (changes(call.name) && step.decisions[call.id] !== true) {
        results.push({ type: "tool_result", tool_use_id: call.id, content: "The person pressed Cancel. Nothing was changed." });
      } else {
        results.push(await runTool(call, ctx));
      }
    }
    messages.push({ role: "user", content: results });
  } else {
    const input = (step.input ?? "").trim();
    if (!input) throw new Error("Say or type something first.");
    // Speaking again instead of pressing Confirm counts as Cancel for whatever was waiting.
    const last = messages.at(-1);
    const open = last?.role === "assistant" ? toolUses(last.content) : [];
    messages.push({
      role: "user",
      content: [
        ...open.map((c): BetaToolResultBlockParam => ({ type: "tool_result", tool_use_id: c.id, content: "Not confirmed: the person said something else instead. Nothing was changed." })),
        { type: "text", text: input.slice(0, 4000) },
      ],
    });
  }

  // Who and when: after the cached part, so the cache still matches tomorrow.
  const context: BetaTextBlockParam = {
    type: "text",
    text: `Now: ${now()} (India time). You're helping ${ctx.actor.displayName} (ERP role: ${ctx.actor.role}${ctx.actor.extraRoles.length ? `, also ${ctx.actor.extraRoles.join(", ")}` : ""}).`,
  };

  for (let round = 0; round < 8; round++) {
    const response = await api().beta.messages.create({
      model: assistantModel(),
      max_tokens: 4096,
      system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }, context],
      tools: TOOL_DEFS,
      messages,
      output_config: { effort: "medium" },
      // If a safety check declines a request, Anthropic re-runs it on a suitable model instead of refusing.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    });
    usage.input += response.usage.input_tokens ?? 0;
    usage.cachedInput += response.usage.cache_read_input_tokens ?? 0;
    usage.output += response.usage.output_tokens ?? 0;
    messages.push({ role: "assistant", content: response.content });

    if (response.stop_reason === "refusal") {
      return { messages, reply: "Sorry, I can't help with that one.", pending: [], usage };
    }
    if (response.stop_reason === "pause_turn") continue;
    const calls = toolUses(response.content);
    if (response.stop_reason !== "tool_use" || !calls.length) {
      return { messages, reply: lastText(response.content) || (response.stop_reason === "max_tokens" ? "That answer got too long. Ask for a shorter one." : ""), pending: [], usage };
    }

    const writes = calls.filter((c) => changes(c.name));
    if (writes.length) {
      return {
        messages,
        reply: lastText(response.content),
        pending: writes.map((c) => ({ id: c.id, name: c.name, title: TOOLS_BY_NAME.get(c.name)?.title ?? c.name, input: (c.input ?? {}) as Record<string, unknown> })),
        usage,
      };
    }
    const results: BetaToolResultBlockParam[] = [];
    for (const call of calls) results.push(await runTool(call, ctx));
    messages.push({ role: "user", content: results });
  }
  return { messages, reply: "That took too many steps. Try asking in smaller parts.", pending: [], usage };
}
