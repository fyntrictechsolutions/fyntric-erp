import { publicOrigin } from "@/lib/mcp/config";

/**
 * OAuth protected resource metadata (RFC 9728) for the Claude connector. Served at
 * /.well-known/oauth-protected-resource (see the rewrites in next.config.ts).
 */
export function GET(req: Request) {
  const origin = publicOrigin(req);
  return Response.json(
    {
      resource: `${origin}/api/mcp`,
      authorization_servers: [origin],
      bearer_methods_supported: ["header"],
      resource_name: "Fyntric ERP",
    },
    { headers: { "Cache-Control": "public, max-age=3600", "Access-Control-Allow-Origin": "*" } },
  );
}
