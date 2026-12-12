import { ROLES, type Role } from "@/config/roles";

/**
 * Settings for the Claude connector (the MCP server at /api/mcp). All come from environment variables, so
 * nothing secret is in the code. See docs/claude-connector.md.
 */

/** Roles that may connect Claude. Default: the whole team (admin, project managers, HR, sales and other staff). */
export function allowedRoles(): Role[] {
  const raw = process.env.MCP_ALLOWED_ROLES || "admin,project_manager,hr_manager,sales,staff";
  return raw
    .split(",")
    .map((r) => r.trim())
    .filter((r): r is Role => (ROLES as readonly string[]).includes(r));
}

/**
 * Where Claude sends people back after they approve the connection. Only these are accepted when a client
 * registers, so a look-alike app can't collect sign-ins. Add more (comma-separated) in MCP_EXTRA_REDIRECT_URIS,
 * for example a local MCP inspector while testing.
 */
const CLAUDE_REDIRECT_URIS = ["https://claude.ai/api/mcp/auth_callback", "https://claude.com/api/mcp/auth_callback"];

export function isAllowedRedirect(uri: string): boolean {
  const extra = (process.env.MCP_EXTRA_REDIRECT_URIS || "")
    .split(",")
    .map((u) => u.trim())
    .filter(Boolean);
  return [...CLAUDE_REDIRECT_URIS, ...extra].includes(uri);
}

/** The ERP's public address, e.g. https://erp.fyntrictech.co.in. Falls back to the address the request came to. */
export function publicOrigin(req: Request): string {
  const configured = process.env.MCP_PUBLIC_URL?.replace(/\/+$/, "");
  return configured || new URL(req.url).origin;
}

/** Time zone for "today" and "now" on new follow-ups (the server itself runs in UTC). */
export const TIME_ZONE = process.env.MCP_TIME_ZONE || "Asia/Kolkata";

/** Tokens issued before this time (unix seconds) stop working: set it to sign everyone out of Claude at once. */
export function tokensNotBefore(): number {
  return Number(process.env.MCP_TOKENS_NOT_BEFORE) || 0;
}

export const firebaseProjectId = () => process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "";
export const firebaseApiKey = () => process.env.NEXT_PUBLIC_FIREBASE_API_KEY || "";
export const storageBucket = () =>
  process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || (firebaseProjectId() ? `${firebaseProjectId()}.firebasestorage.app` : "");
export const emulatorMode = () => process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATORS === "true";
