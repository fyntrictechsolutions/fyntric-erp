import type { BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { assistantModel, continueTurn } from "@/lib/assistant/run";
import { publicOrigin } from "@/lib/mcp/config";
import { loadActor, verifyIdToken } from "@/lib/mcp/firebaseUser";
import { FirestoreRest } from "@/lib/mcp/firestore";

/**
 * The in-app voice assistant. The browser sends the person's Firebase ID token, the conversation so far and
 * either what they said or their Confirm / Cancel answers. Only people an admin turned the assistant on for
 * (Users & roles) can use it; everything runs as them. Needs ANTHROPIC_API_KEY in Vercel.
 */

export const maxDuration = 60;

/** A long conversation costs more on every turn: past this, ask for a new one. */
const MAX_HISTORY_BYTES = 300_000;

const fail = (status: number, error: string) => Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(req: Request) {
  if (!process.env.ANTHROPIC_API_KEY) return fail(503, "The assistant isn't set up yet: an admin needs to add ANTHROPIC_API_KEY in Vercel.");

  const idToken = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!idToken) return fail(401, "Sign in again.");
  let uid: string;
  let email: string;
  try {
    ({ uid, email } = await verifyIdToken(idToken));
  } catch {
    return fail(401, "Your sign-in expired. Reload the page.");
  }
  const fs = new FirestoreRest(idToken);
  const actor = await loadActor(fs, uid, email).catch(() => null);
  if (!actor?.active) return fail(403, "Your account isn't active.");
  if (!actor.voiceAssistant) return fail(403, "The assistant isn't turned on for you. An admin can turn it on in Users & roles.");

  const body = (await req.json().catch(() => null)) as { messages?: unknown; input?: unknown; decisions?: unknown } | null;
  if (!body) return fail(400, "Bad request.");
  const history = Array.isArray(body.messages) ? (body.messages as BetaMessageParam[]) : [];
  if (JSON.stringify(history).length > MAX_HISTORY_BYTES) return fail(413, "This conversation is long. Start a new one.");
  const decisions = body.decisions && typeof body.decisions === "object" ? (body.decisions as Record<string, boolean>) : undefined;
  const input = typeof body.input === "string" ? body.input : undefined;

  try {
    const result = await continueTurn(history, decisions ? { decisions } : { input }, { fs, actor, idToken, origin: publicOrigin(req) });
    return Response.json({ ...result, model: assistantModel() }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (status === 429) return fail(429, "The assistant is busy. Try again in a minute.");
    if (status === 401 || status === 403) return fail(502, "The assistant's API key was refused. An admin should check ANTHROPIC_API_KEY.");
    if (status === 400 && /credit|billing/i.test(String((e as Error).message))) return fail(402, "The assistant's API credit has run out. An admin can top it up in the Anthropic Console.");
    console.error("assistant", e);
    return fail(500, e instanceof Error && !status ? e.message : "The assistant couldn't answer. Try again.");
  }
}
