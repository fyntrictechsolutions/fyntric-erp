import { mayConnect, signedInAs } from "@/lib/mcp/firebaseUser";
import { pkceMatches, seal, TTL, unseal, type CodeGrant } from "@/lib/mcp/tokens";

const fail = (error: string, description: string, status = 400) =>
  Response.json({ error, error_description: description }, { status, headers: { "Cache-Control": "no-store" } });

/** Reads the form body (the OAuth standard), or JSON as a fallback. */
async function params(req: Request): Promise<Record<string, string>> {
  const type = req.headers.get("content-type") ?? "";
  if (type.includes("application/json")) return ((await req.json().catch(() => ({}))) as Record<string, string>) ?? {};
  return Object.fromEntries(new URLSearchParams(await req.text()));
}

/**
 * OAuth token endpoint for the Claude connector: swaps the one-time code (with its PKCE verifier) for tokens,
 * and renews them with the refresh token. Each time, the person's Firebase sign-in and ERP role are checked again,
 * so turning someone's account off in the ERP also cuts Claude off.
 */
export async function POST(req: Request) {
  const p = await params(req);
  let grant: CodeGrant | null = null;

  if (p.grant_type === "authorization_code") {
    grant = await unseal<CodeGrant>("code", p.code);
    if (!grant) return fail("invalid_grant", "The code is invalid or has expired.");
    if (grant.cid !== p.client_id) return fail("invalid_grant", "The code was issued to another client.");
    if (grant.ru !== p.redirect_uri) return fail("invalid_grant", "redirect_uri doesn't match.");
    if (!p.code_verifier || !pkceMatches(p.code_verifier, grant.cc)) return fail("invalid_grant", "PKCE check failed.");
  } else if (p.grant_type === "refresh_token") {
    grant = await unseal<CodeGrant>("refresh", p.refresh_token);
    if (!grant) return fail("invalid_grant", "The refresh token is invalid or has expired.");
    if (p.client_id && grant.cid !== p.client_id) return fail("invalid_grant", "The refresh token was issued to another client.");
  } else {
    return fail("unsupported_grant_type", "Use authorization_code or refresh_token.");
  }

  try {
    const { actor, refreshToken } = await signedInAs(grant.rt, grant.uid);
    if (!mayConnect(actor)) return fail("invalid_grant", "This ERP account can no longer use Claude.");
    const base = { uid: grant.uid, rt: refreshToken, cid: grant.cid };
    return Response.json(
      {
        access_token: await seal("access", base),
        token_type: "Bearer",
        expires_in: TTL.access,
        refresh_token: await seal("refresh", base),
        scope: "erp",
      },
      { headers: { "Cache-Control": "no-store", Pragma: "no-cache" } },
    );
  } catch (e) {
    return fail("invalid_grant", e instanceof Error ? e.message : "Sign-in check failed.");
  }
}
