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

## Tools

Read-only tools only look. "Writes" tools change records (each one goes to the activity log). Nothing deletes,
and nothing is sent to a client or emailed.

**Me and the day**

| Tool | Does | |
| --- | --- | --- |
| `whoami` | Which ERP account and role Claude is acting as | Read only |
| `daily_summary` | Your check-in, follow-ups due today and overdue, tasks overdue or due soon (yours, or all for admins/PMs), invoices overdue or due this week, recurring charges due in 14 days, leave waiting for approval, who's in today. Each part only if the role can see it | Read only |
| `my_day` | Today's check-in, breaks and hours | Read only |
| `check_in`, `take_break`, `resume_work`, `check_out` | Same as the check-in card, always at the current time (corrections stay with admins/PMs in the app) | Writes |
| `apply_leave`, `find_leave_requests` | Ask for leave; list your own (HR/admin see everyone's) | Writes / read |
| `review_leave` | HR/admin approve or reject a pending request, with a note | Writes |

**Sales**

| Tool | Does | |
| --- | --- | --- |
| `find_leads`, `get_lead` | Search leads; one lead with its follow-ups | Read only |
| `create_lead`, `update_lead` | New lead (+ its introduction call); stage, details, notes | Writes |
| `add_followup`, `update_followup` | Schedule a call/meeting; mark done, missed or rescheduled | Writes |
| `convert_lead_to_client` | As Convert to client: makes the client, marks the lead won, moves its documents to the client | Writes |
| `find_clients` | Search clients | Read only |
| `find_products` | The price list, for estimate and invoice lines | Read only |
| `create_quick_estimate`, `update_estimate_status` | Draft quick estimate with one-time / yearly / monthly lines and a discount per group; mark sent, approved… | Writes |
| `get_proposal_format`, `create_sow_from_json` | Draft proposal / SOW from the fyntric-proposal JSON | Read / writes |
| `find_documents` | A lead's, client's or project's documents, quick estimates and invoices | Read only |
| `mark_document_accepted` | Proposal accepted / NDA or agreement signed: by whom, when, optional signed scan (PDF or image, 5 MB) | Writes |

**Money**

| Tool | Does | |
| --- | --- | --- |
| `find_invoices`, `get_invoice` | Search invoices, unpaid or due within N days; one invoice with lines and payments | Read only |
| `create_invoice` | **Draft** invoice: own lines, or from a quick estimate (one-time lines; yearly/monthly lines go to Recurring billing from `recurringFirstDue`), or the next period of a recurring charge (moves its next date on) | Writes |
| `record_payment` | Money received against an invoice; updates paid, balance and status. Can't exceed the balance due | Writes (money) |
| `find_recurring_charges` | AMC, hosting… with next billing date | Read only |
| `record_expense`, `find_expenses` | Expense / claim (pending until approved); admins can say who paid | Writes / read |

**Projects**

| Tool | Does | |
| --- | --- | --- |
| `find_projects`, `create_project`, `update_project` | Search (Other Staff: their team's projects), create, update | Read / writes |
| `add_project_note`, `upload_project_file` | Note or file (3 MB) under Files & notes | Writes |
| `find_team_members` | Employees, to assign tasks | Read only |
| `list_project_tasks`, `add_project_task`, `update_project_task` | Task planner: list, add (assign, due date), move between columns. Team members move only their own tasks. Project progress follows | Read / writes |
| `get_delivery_checklist`, `add_checklist_items`, `tick_checklist_item` | Delivery checklist | Read / writes |

**Hiring**

| Tool | Does | |
| --- | --- | --- |
| `find_candidates` | Search candidates (HR/admin) | Read only |
| `upload_signed_offer_letter` | Signed offer letter (PDF or image, 0.7 MB, like the app) under Signed offer letter on the candidate's page | Writes |

**Chat** (only the person's own chats; Claude can never see anyone else's)

| Tool | Does | |
| --- | --- | --- |
| `list_my_chats` | Your direct chats and groups, newest first, with the last message and unread flag | Read only |
| `read_chat` | Messages of one of your chats (by id, person's name or group name). Doesn't mark them read in the app | Read only |
| `send_chat_message` | Sends a text message as you, in a chat or as a direct message to a colleague (starts the chat if needed), with the usual notification | Writes |

Still left out on purpose: **any delete**, sending documents or emails to a client, payroll and salaries. Add tools in
`src/lib/mcp/tools*.ts`. Anything that deletes, sends to a client or moves money should be added with care and kept
on "Needs approval" in Claude.

There is no orders module in this ERP. "Place an order" belongs to the Oval Farms ERP, which would get its own
connector the same way.

Where Claude's connector settings let you choose per tool (allow, ask first, or off), the recommended start is: read-only tools on Always allow, every write tool on Needs approval until you trust it. Keep `record_payment` and `send_chat_message` on Needs approval.

## Setup (once)

1. In Vercel, add these environment variables (Production, and Preview if you want to test there), then redeploy:

   | Variable | Value |
   | --- | --- |
   | `MCP_SECRET` | A long random string, e.g. `openssl rand -base64 48`. Mark it **Sensitive**. Changing it signs everyone out of Claude. |
   | `MCP_PUBLIC_URL` | The ERP's address, e.g. `https://erp.fyntrictech.co.in` |
   | `MCP_ALLOWED_ROLES` | Optional. Default `admin,project_manager,hr_manager,sales,staff` (the whole team; clients, investors and viewers can't connect). The rules still decide what each role can do |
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
src/lib/mcp/tools.ts                     Leads, follow-ups, projects, proposals (and the full list)
src/lib/mcp/tools-crm.ts                 Convert lead, documents, mark accepted
src/lib/mcp/tools-work.ts                Tasks, checklist, attendance, leave, daily summary
src/lib/mcp/tools-money.ts               Products, quick estimates, invoices, payments, recurring, expenses
src/lib/mcp/tools-people.ts              Hiring: candidates, signed offer letter
src/lib/mcp/tools-chat.ts                Chat: list, read, send (own chats only)
src/lib/mcp/toolkit.ts                   Shared helpers (find, log, Storage upload)
src/lib/mcp/rpc.ts                       MCP JSON-RPC handling
src/lib/mcp/firestore.ts                 Firestore REST client, write builders, activity log entry
src/lib/mcp/firebaseUser.ts              ID token checks, refresh, profile and role check
src/lib/mcp/tokens.ts                    Encrypted tokens, client ids, PKCE
src/lib/mcp/config.ts                    Environment settings
```
