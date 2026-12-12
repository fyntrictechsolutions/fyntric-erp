import { isAllowedRedirect } from "@/lib/mcp/config";
import { issueClientId } from "@/lib/mcp/tokens";

const fail = (error: string, description: string) => Response.json({ error, error_description: description }, { status: 400 });

/**
 * Dynamic client registration (RFC 7591), which Claude uses when the connector is added. Only Claude's own
 * callback addresses are accepted (plus any in MCP_EXTRA_REDIRECT_URIS), so no other app can use this sign-in.
 */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { redirect_uris?: unknown; client_name?: unknown } | null;
  const uris = Array.isArray(body?.redirect_uris) ? body.redirect_uris.filter((u): u is string => typeof u === "string") : [];
  if (!uris.length) return fail("invalid_redirect_uri", "redirect_uris is required.");
  const refused = uris.filter((u) => !isAllowedRedirect(u));
  if (refused.length) return fail("invalid_redirect_uri", `Not an allowed redirect URI: ${refused.join(", ")}`);

  const name = typeof body?.client_name === "string" ? body.client_name : "Claude";
  const clientId = await issueClientId({ redirectUris: uris, name });
  return Response.json(
    {
      client_id: clientId,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: name,
      redirect_uris: uris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    { status: 201, headers: { "Cache-Control": "no-store" } },
  );
}
