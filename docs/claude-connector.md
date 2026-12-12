# Claude connector (MCP server)

Lets people at Fyntric ask Claude, in plain words, to work in the ERP: "add a lead for Anil from Kozhikode Motors,
interested in a mobile app", "move the Kozhikode Motors lead to proposal sent", "add a follow-up call with him on
Monday at 11", "create a project for Kozhikode Motors", "write the SOW for this lead".

It's an MCP server inside this app, at `/api/mcp`, added to Claude as a custom connector.

## How it works

```
Claude ──(MCP over HTTPS, Bearer token)──> /api/mcp ──(Firestore REST, the person's own Firebase ID token)──> Firestore
                                                       └─(Storage REST, same token)──> Firebase Storage
```

- **Runs as the person, so the rules still decide.** When someone connects Claude they sign in to the ERP as usual
  (email/password or Google) on `/mcp/authorize` and press Allow. From then on every call runs with *their* Firebase
  ID token against Firestore's REST API, the same way `/api/payslip-email` already works. `firestore.rules` and
  `storage.rules` apply exactly as in the browser: a Sales user can't create a project, nobody can read payroll
  through Claude unless their role already can.
- **Same records as the app.** Each tool writes the fields the app's own forms write (`src/config/modules/*`):
  a new lead also gets its "Introduction Call" follow-up like `leadsModule.afterCreate`; a proposal from JSON uses
  `parseProposalJson` from `src/lib/proposalJson.ts`; a project file goes to `projects/{id}/{assetId}/{name}` in
  Storage plus `projects/{id}/assets/{assetId}`, like the Files & notes tab.
- **Activity log.** Every change also writes a `logs` entry in the same commit, with the note "Done through
  Claude" and device "Claude (connector)", so it shows on Admin > Activity log.
- **No database for tokens.** Tokens are encrypted with `MCP_SECRET` (JWE, A256GCM). A token carries the person's
  uid and Firebase refresh token, which the server swaps for a fresh ID token when needed. Nothing new is stored.
- **No new packages.** The MCP protocol part is small (initialize, tools/list, tools/call) and is in
  `src/lib/mcp/rpc.ts`; `jose` was already a dependency.

## Tools in this first set

| Tool | Does | Asks Claude to confirm? |
| --- | --- | --- |
| `whoami` | Which ERP account and role Claude is acting as | Read only |
| `find_leads`, `get_lead` | Search leads; one lead with its follow-ups | Read only |
| `create_lead` | New lead (+ its introduction call follow-up) | Writes |
| `update_lead` | Stage, contact details, address, value, services, notes (or add a dated note) | Writes |
| `add_followup`, `update_followup` | Schedule a call/meeting; mark done with summary, missed or rescheduled | Writes |
| `find_clients`, `find_projects` | Search clients and projects (to get ids) | Read only |
| `create_project`, `update_project` | New project; status, priority, dates, budget, description | Writes |
| `add_project_note` | Note under the project's Files & notes | Writes |
| `upload_project_file` | File (up to 3 MB, base64) under the project's Files & notes | Writes |
| `get_proposal_format` | The fyntric-proposal JSON instructions and example (`aiPrompt()`) | Read only |
| `create_sow_from_json` | Draft proposal / SOW linked to a lead, client or project. Stays a draft; nothing is sent | Writes |

Left out on purpose for now: **any delete**, convert lead to client, invoices, payments, payroll and HR. Add them
one at a time in `src/lib/mcp/tools.ts`. Anything that deletes, sends to a client or moves money should only be
added with `destructiveHint: true` and kept on "Needs approval" in Claude.

There is no orders module in this ERP. "Place an order" belongs to the Oval Farms ERP, which would get its own
connector the same way.

Where Claude's connector settings let you choose per tool (allow, ask first, or off), the recommended start is: read-only tools on Always allow, every write tool on Needs approval until you trust it.

## Setup (once)

1. In Vercel, add these environment variables (Production, and Preview if you want to test there), then redeploy:

   | Variable | Value |
   | --- | --- |
   | `MCP_SECRET` | A long random string, e.g. `openssl rand -base64 48`. Mark it **Sensitive**. Changing it signs everyone out of Claude. |
   | `MCP_PUBLIC_URL` | The ERP's address, e.g. `https://erp.fyntrictech.co.in` |
   | `MCP_ALLOWED_ROLES` | Optional. Default `admin,project_manager,sales` |
   | `MCP_TOKENS_NOT_BEFORE` | Optional. A unix time: tokens issued before it stop working (sign everyone out of Claude at once) |
   | `MCP_TIME_ZONE` | Optional. Default `Asia/Kolkata` |

   The Firebase values (`NEXT_PUBLIC_FIREBASE_*`) are already there.
2. In Claude: **Settings > Connectors > Add custom connector**. Name `Fyntric ERP`, URL `https://<erp address>/api/mcp`.
   Claude opens the ERP's "Allow Claude" page; sign in and press **Allow**. (On a Team or Enterprise plan an owner
   adds the connector for the organisation first.)
3. Try: "Using Fyntric ERP, who am I?" then "find my newest five leads".

## Security notes

- Only Claude's own callback addresses can register (`src/lib/mcp/config.ts`); add others (e.g. the MCP Inspector
  while testing) in `MCP_EXTRA_REDIRECT_URIS`.
- PKCE (S256) is required. Codes last 5 minutes, access tokens 1 hour, refresh tokens 30 days.
- To cut one person off: turn their account off in Admin > Users & roles (the rules then refuse everything, and the
  token endpoint refuses to renew), or revoke their Firebase sign-in in the Firebase console.
- To cut everyone off: set `MCP_TOKENS_NOT_BEFORE` to now, or change `MCP_SECRET`.
- Firestore reads count toward the daily quota: `find_*` tools read up to 500 records of a collection per call.

## Testing locally

With the emulators (`npm run emulators`, `npm run seed:demo`, `npm run dev`), set `MCP_SECRET` in `.env.local` and
`MCP_EXTRA_REDIRECT_URIS=http://localhost:6274/oauth/callback`, then run the MCP Inspector
(`npx @modelcontextprotocol/inspector`) against `http://localhost:3000/api/mcp`. In emulator mode the server accepts
the Auth emulator's unsigned tokens; it never does with the real project.

## Files

```
src/app/api/mcp/route.ts                 MCP endpoint (POST)
src/app/api/mcp/oauth/{server,resource}  OAuth discovery (served at /.well-known/... via next.config.ts rewrites)
src/app/api/mcp/oauth/register           Client registration (Claude registers itself)
src/app/api/mcp/oauth/authorize          Checks the sign-in from the Allow page, issues the one-time code
src/app/api/mcp/oauth/token              Code and refresh-token exchange
src/app/mcp/authorize/page.tsx           "Allow Claude" page (components/mcp/AuthorizeClaude.tsx)
src/lib/mcp/tools.ts                     The tools
src/lib/mcp/rpc.ts                       MCP JSON-RPC handling
src/lib/mcp/firestore.ts                 Firestore REST client, write builders, activity log entry
src/lib/mcp/firebaseUser.ts              ID token checks, refresh, profile and role check
src/lib/mcp/tokens.ts                    Encrypted tokens, client ids, PKCE
src/lib/mcp/config.ts                    Environment settings
```
