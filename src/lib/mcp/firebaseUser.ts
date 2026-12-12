import { createHash } from "node:crypto";
import { createRemoteJWKSet, decodeJwt, jwtVerify } from "jose";
import { hasRole, type UserRole } from "@/config/roles";
import { allowedRoles, firebaseApiKey, firebaseProjectId, emulatorMode } from "./config";
import { FirestoreRest, type Actor } from "./firestore";

/** Firebase sign-in on the server: checking ID tokens, renewing them from a refresh token, and reading the profile. */

const JWKS = createRemoteJWKSet(new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"));

/** Checks a Firebase ID token and returns the uid. Throws if it isn't valid for this project. */
export async function verifyIdToken(idToken: string): Promise<{ uid: string; email: string }> {
  const projectId = firebaseProjectId();
  if (emulatorMode()) {
    // The Auth emulator's tokens aren't signed. Only ever accepted when the app runs against the emulators.
    const p = decodeJwt(idToken);
    return { uid: String(p.user_id ?? p.sub), email: String(p.email ?? "") };
  }
  const { payload } = await jwtVerify(idToken, JWKS, { issuer: `https://securetoken.google.com/${projectId}`, audience: projectId });
  return { uid: String(payload.sub), email: String(payload.email ?? "") };
}

interface Fresh {
  idToken: string;
  refreshToken: string;
  uid: string;
  expiresAt: number;
}

// Warm serverless instances reuse ID tokens for up to ~50 minutes instead of renewing on every call.
const cache = new Map<string, Fresh>();
const keyOf = (rt: string) => createHash("sha256").update(rt).digest("base64url");

/** A current ID token for the person behind a Firebase refresh token. Throws if the sign-in was revoked. */
export async function idTokenFor(refreshToken: string): Promise<Fresh> {
  const hit = cache.get(keyOf(refreshToken));
  if (hit && hit.expiresAt > Date.now() + 60_000) return hit;

  const host = emulatorMode() ? "http://127.0.0.1:9099/securetoken.googleapis.com" : "https://securetoken.googleapis.com";
  const res = await fetch(`${host}/v1/token?key=${encodeURIComponent(firebaseApiKey())}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken }),
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Your ERP sign-in for Claude has expired or was revoked. Reconnect Fyntric ERP in Claude.");
  const body = (await res.json()) as { id_token: string; refresh_token: string; user_id: string; expires_in: string };
  const fresh: Fresh = {
    idToken: body.id_token,
    refreshToken: body.refresh_token || refreshToken,
    uid: body.user_id,
    expiresAt: Date.now() + Number(body.expires_in || 3600) * 1000,
  };
  if (cache.size > 500) cache.clear();
  cache.set(keyOf(refreshToken), fresh);
  return fresh;
}

/** The person's ERP profile (role, name, employee link), read with their own token. */
export async function loadActor(fs: FirestoreRest, uid: string, email: string): Promise<Actor | null> {
  const u = await fs.get(`users/${uid}`);
  if (!u) return null;
  return {
    uid,
    email: String(u.email ?? email ?? ""),
    displayName: String(u.displayName ?? email ?? "Someone"),
    role: String(u.role ?? "pending"),
    extraRoles: Array.isArray(u.extraRoles) ? u.extraRoles.map(String) : [],
    employeeId: typeof u.employeeId === "string" ? u.employeeId : null,
    active: u.active === true,
    voiceAssistant: u.voiceAssistant === true,
  };
}

/** True when this person may use Claude with the ERP (active, and in one of MCP_ALLOWED_ROLES). */
export function mayConnect(actor: Actor | null): actor is Actor {
  if (!actor || !actor.active) return false;
  return hasRole({ role: actor.role as UserRole, extraRoles: actor.extraRoles }, ...allowedRoles());
}

/** Everything a tool call needs, from a grant's refresh token. */
export async function signedInAs(refreshToken: string, expectedUid: string): Promise<{ fs: FirestoreRest; actor: Actor | null; idToken: string; refreshToken: string }> {
  const fresh = await idTokenFor(refreshToken);
  if (fresh.uid !== expectedUid) throw new Error("This connection belongs to someone else. Reconnect Fyntric ERP in Claude.");
  const fs = new FirestoreRest(fresh.idToken);
  const { email } = await verifyIdToken(fresh.idToken);
  return { fs, actor: await loadActor(fs, fresh.uid, email), idToken: fresh.idToken, refreshToken: fresh.refreshToken };
}
