import { FirestoreError } from "./firestore";
import { TOOLS, TOOLS_BY_NAME, type ToolContext } from "./tools";

/**
 * A small, stateless MCP server (JSON-RPC 2.0 over Streamable HTTP, JSON responses only). It answers
 * initialize, ping, tools/list and tools/call; no sessions, streams or resources are needed for this.
 */

const SUPPORTED_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
const SERVER_INFO = { name: "fyntric-erp", title: "Fyntric ERP", version: "0.2.0" };

export const INSTRUCTIONS = `Tools for Fyntric ERP, the company's own ERP: leads, follow-ups, clients, projects (tasks, delivery checklist, files), proposals and documents, quick estimates, invoices, payments, recurring billing, expenses, attendance, leave and hiring.
Every action runs as the signed-in person and their ERP role decides what's allowed; each change is recorded in the ERP's activity log.
Before changing a record, find it first (find_leads, find_clients, find_projects, find_invoices, find_team_members, find_candidates…) and use its id. If more than one record fits what the person said, ask which one.
Dates are YYYY-MM-DD and times HH:MM in India time. Amounts are INR.
For "what's on today" or a morning check, use daily_summary.
For a proposal or SOW, call get_proposal_format first, write the JSON in that format, then create_sow_from_json. It stays a draft in the ERP.
Invoices are created as drafts. Confirm the amount, date and invoice with the person before record_payment, and ask before check_out or review_leave.`;

interface RpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

type RpcResponse = { jsonrpc: "2.0"; id: string | number | null; result?: unknown; error?: { code: number; message: string } };

const ok = (id: RpcRequest["id"], result: unknown): RpcResponse => ({ jsonrpc: "2.0", id: id ?? null, result });
const fail = (id: RpcRequest["id"], code: number, message: string): RpcResponse => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

/** Handles one JSON-RPC message. Returns null for notifications and responses, which get no reply. */
export async function handleMessage(msg: unknown, ctx: ToolContext): Promise<RpcResponse | null> {
  if (!msg || typeof msg !== "object" || (msg as RpcRequest).jsonrpc !== "2.0") return fail(null, -32600, "Invalid request");
  const req = msg as RpcRequest;
  if (typeof req.method !== "string") return null; // A response to something we sent: nothing to do.
  const isNotification = req.id === undefined;

  try {
    switch (req.method) {
      case "initialize": {
        const asked = String(req.params?.protocolVersion ?? "");
        return ok(req.id, {
          protocolVersion: SUPPORTED_VERSIONS.includes(asked) ? asked : SUPPORTED_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions: INSTRUCTIONS,
        });
      }
      case "ping":
        return isNotification ? null : ok(req.id, {});
      case "tools/list":
        return ok(req.id, {
          tools: TOOLS.map(({ name, title, description, inputSchema, annotations }) => ({ name, title, description, inputSchema, annotations: { title, ...annotations, openWorldHint: false } })),
        });
      case "tools/call": {
        const name = String(req.params?.name ?? "");
        const tool = TOOLS_BY_NAME.get(name);
        if (!tool) return fail(req.id, -32602, `Unknown tool: ${name}`);
        const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
        try {
          const result = await tool.run(args, ctx);
          return ok(req.id, { content: [{ type: "text", text: JSON.stringify(result, null, 2) }], structuredContent: result, isError: false });
        } catch (e) {
          // Tool errors go back to Claude as results, so it can tell the person or fix its input.
          const message = e instanceof FirestoreError || e instanceof Error ? e.message : String(e);
          return ok(req.id, { content: [{ type: "text", text: message }], isError: true });
        }
      }
      default:
        if (isNotification || req.method.startsWith("notifications/")) return null;
        return fail(req.id, -32601, `Method not found: ${req.method}`);
    }
  } catch (e) {
    return isNotification ? null : fail(req.id, -32603, e instanceof Error ? e.message : "Internal error");
  }
}
