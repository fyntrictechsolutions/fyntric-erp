import { publicOrigin } from "@/lib/mcp/config";
import { mayConnect, signedInAs } from "@/lib/mcp/firebaseUser";
import { handleMessage } from "@/lib/mcp/rpc";
import { unseal } from "@/lib/mcp/tokens";

/**
 * The Claude connector: an MCP server (Streamable HTTP, stateless, JSON responses).
 * Add https://<erp address>/api/mcp as a custom connector in Claude. See docs/claude-connector.md.
 */

function unauthorized(req: Request, message: string) {
  const metadata = `${publicOrigin(req)}/.well-known/oauth-protected-resource/api/mcp`;
  return Response.json(
    { jsonrpc: "2.0", id: null, error: { code: -32001, message } },
    { status: 401, headers: { "WWW-Authenticate": `Bearer resource_metadata="${metadata}", error="invalid_token"`, "Cache-Control": "no-store" } },
  );
}

export async function POST(req: Request) {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  const grant = await unseal("access", token);
  if (!grant) return unauthorized(req, "Sign in to Fyntric ERP to use this connector.");

  let session: Awaited<ReturnType<typeof signedInAs>>;
  try {
    session = await signedInAs(grant.rt, grant.uid);
  } catch (e) {
    return unauthorized(req, e instanceof Error ? e.message : "Sign in again.");
  }
  const { fs, actor, idToken } = session;
  if (!mayConnect(actor)) {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32003, message: "Your ERP role can't use Claude with the ERP." } }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400 });
  }

  const ctx = { fs, actor, idToken, origin: publicOrigin(req) };
  const messages = Array.isArray(body) ? body : [body];
  const replies = (await Promise.all(messages.map((m) => handleMessage(m, ctx)))).filter((r) => r !== null);

  // Only notifications or responses came in: accepted, nothing to say.
  if (!replies.length) return new Response(null, { status: 202 });
  return Response.json(Array.isArray(body) ? replies : replies[0], { headers: { "Cache-Control": "no-store" } });
}

/** This server doesn't push messages on its own, so there's no event stream to open. */
export function GET() {
  return new Response("Method not allowed", { status: 405, headers: { Allow: "POST" } });
}

export function DELETE() {
  return new Response("Method not allowed", { status: 405, headers: { Allow: "POST" } });
}
