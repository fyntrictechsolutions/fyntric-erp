"use client";

import { Bot, ShieldCheck, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { CenteredMessage } from "@/components/auth/AuthGate";
import { useAuth } from "@/components/auth/AuthProvider";
import { Button, buttonClasses } from "@/components/ui/Button";
import { FullPageSpinner } from "@/components/ui/Spinner";
import { ROLE_LABELS, type UserRole } from "@/config/roles";

const KEYS = ["response_type", "client_id", "redirect_uri", "code_challenge", "code_challenge_method", "state", "scope", "resource"] as const;

/**
 * The page Claude opens when someone adds the Fyntric ERP connector. They sign in to the ERP as usual,
 * then allow Claude to act as them. Claude gets only what their ERP role allows, and every change it makes
 * is in the activity log, marked "Done through Claude".
 */
export function AuthorizeClaude() {
  const { loading, user, profile } = useAuth();
  const [params, setParams] = useState<Record<string, string> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    setParams(Object.fromEntries(KEYS.flatMap((k) => (q.get(k) ? [[k, q.get(k)!]] : []))));
  }, []);

  const answer = async (deny: boolean) => {
    if (!params || !user) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/mcp/oauth/authorize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deny, idToken: deny ? undefined : await user.getIdToken(), refreshToken: deny ? undefined : user.refreshToken, params }),
      });
      const body = (await res.json()) as { redirect?: string; error?: string };
      if (!res.ok || !body.redirect) throw new Error(body.error ?? "Something went wrong.");
      window.location.assign(body.redirect);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  if (loading || !params) return <FullPageSpinner />;

  if (!params.client_id || !params.redirect_uri) {
    return <CenteredMessage icon={<TriangleAlert className="size-6" />} title="Nothing to connect" body="Open this page by adding the Fyntric ERP connector in Claude." />;
  }

  if (!user || !profile) {
    const next = `/mcp/authorize${window.location.search}`;
    return (
      <CenteredMessage
        icon={<Bot className="size-6" />}
        title="Sign in to connect Claude"
        body="Sign in to Fyntric ERP first. You'll come back here to allow Claude."
        action={<a className={buttonClasses()} href={`/login?next=${encodeURIComponent(next)}`}>Sign in</a>}
      />
    );
  }

  const role = ROLE_LABELS[profile.role as UserRole] ?? profile.role;
  return (
    <CenteredMessage
      icon={<ShieldCheck className="size-6" />}
      title="Allow Claude to work in Fyntric ERP?"
      body={`Claude will act as ${profile.displayName} (${role}). It can find and change leads, follow-ups, projects, project files and proposals, only as far as your role allows. It can't delete anything. Every change it makes is saved in the activity log. You can disconnect it in Claude at any time.${error ? ` Problem: ${error}` : ""}`}
      action={
        <div className="flex gap-3">
          <Button variant="secondary" disabled={busy} onClick={() => void answer(true)}>Cancel</Button>
          <Button disabled={busy} onClick={() => void answer(false)}>Allow</Button>
        </div>
      }
    />
  );
}
