import { publicOrigin } from "@/lib/mcp/config";

/**
 * OAuth authorization server metadata (RFC 8414) for the Claude connector. Served at
 * /.well-known/oauth-authorization-server (see the rewrites in next.config.ts).
 * Sign-in is the ERP's own Firebase sign-in, on /mcp/authorize.
 */
export function GET(req: Request) {
  const origin = publicOrigin(req);
  return Response.json(
    {
      issuer: origin,
      authorization_endpoint: `${origin}/mcp/authorize`,
      token_endpoint: `${origin}/api/mcp/oauth/token`,
      registration_endpoint: `${origin}/api/mcp/oauth/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      scopes_supported: ["erp"],
    },
    { headers: { "Cache-Control": "public, max-age=3600", "Access-Control-Allow-Origin": "*" } },
  );
}
