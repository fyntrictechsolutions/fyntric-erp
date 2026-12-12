import type { Metadata } from "next";
import { AuthorizeClaude } from "@/components/mcp/AuthorizeClaude";

export const metadata: Metadata = { title: "Connect Claude" };

/** Approval page for the Claude connector (OAuth authorization endpoint). */
export default function AuthorizeClaudePage() {
  return <AuthorizeClaude />;
}
