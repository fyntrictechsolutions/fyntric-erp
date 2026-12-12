import { mayConnect, signedInAs, verifyIdToken } from "@/lib/mcp/firebaseUser";
import { readClientId, seal } from "@/lib/mcp/tokens";

interface Body {
  idToken?: string;
  refreshToken?: string;
  deny?: boolean;
  params?: Record<string, string | undefined>;
}

const fail = (status: number, error: string) => Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

function back(redirectUri: string, values: Record<string, string | undefined>) {
  const url = new URL(redirectUri);
  for (const [k, v] of Object.entries(values)) if (v) url.searchParams.set(k, v);
  return Response.json({ redirect: url.toString() }, { headers: { "Cache-Control": "no-store" } });
}

/**
 * Called by the /mcp/authorize page once the person has signed in to the ERP and pressed Allow (or Cancel).
 * Checks the request came from a registered client with its own redirect address, checks the person's
 * Firebase sign-in and ERP role, and returns where to send the browser: back to Claude with a one-time code.
 */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as Body;
  const p = body.params ?? {};

  // Never redirect anywhere until the client and its redirect address check out.
  const client = await readClientId(p.client_id);
  if (!client) return fail(400, "This connection request isn't from a registered app. Start again from Claude.");
  if (!p.redirect_uri || !client.redirectUris.includes(p.redirect_uri)) return fail(400, "The return address in this request doesn't match the app. Start again from Claude.");

  if (body.deny) return back(p.redirect_uri, { error: "access_denied", state: p.state });
  if (p.response_type !== "code") return back(p.redirect_uri, { error: "unsupported_response_type", state: p.state });
  if (!p.code_challenge || p.code_challenge_method !== "S256") return back(p.redirect_uri, { error: "invalid_request", error_description: "PKCE (S256) is required.", state: p.state });

  if (!body.idToken || !body.refreshToken) return fail(401, "Sign in to the ERP first.");
  let uid: string;
  try {
    ({ uid } = await verifyIdToken(body.idToken));
  } catch {
    return fail(401, "Your ERP sign-in has expired. Reload the page and try again.");
  }

  try {
    const { actor, refreshToken } = await signedInAs(body.refreshToken, uid);
    if (!mayConnect(actor)) return fail(403, "Your ERP role can't connect Claude. Ask an admin if you need it.");
    const code = await seal("code", { uid, rt: refreshToken, cid: p.client_id!, cc: p.code_challenge, ru: p.redirect_uri });
    return back(p.redirect_uri, { code, state: p.state });
  } catch (e) {
    return fail(401, e instanceof Error ? e.message : "Sign-in check failed.");
  }
}
