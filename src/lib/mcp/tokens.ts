import { createHash, timingSafeEqual } from "node:crypto";
import { EncryptJWT, jwtDecrypt, jwtVerify, SignJWT } from "jose";
import { tokensNotBefore } from "./config";

/**
 * Tokens for the Claude connector. Nothing is stored on our side: each token is encrypted (or, for client ids,
 * signed) with MCP_SECRET, so only this server can read it. A grant carries the person's Firebase uid and their
 * Firebase refresh token, so every action Claude takes runs as that person and Firestore's rules still decide.
 */

const AUDIENCE = "fyntric-erp-mcp";

function secret(): string {
  const s = process.env.MCP_SECRET;
  if (!s || s.length < 32) throw new Error("MCP_SECRET is missing or shorter than 32 characters. See docs/claude-connector.md.");
  return s;
}

/** Separate 32-byte keys for encrypting and signing, both derived from MCP_SECRET. */
const encKey = () => createHash("sha256").update(`enc:${secret()}`).digest();
const signKey = () => createHash("sha256").update(`sign:${secret()}`).digest();

export type TokenKind = "code" | "access" | "refresh";

export interface Grant {
  /** Firebase uid of the person who approved the connection. */
  uid: string;
  /** Their Firebase refresh token. */
  rt: string;
  /** The OAuth client the grant was made for. */
  cid: string;
}

export interface CodeGrant extends Grant {
  /** PKCE code challenge (S256). */
  cc: string;
  /** Redirect URI the code was issued for. */
  ru: string;
}

export const TTL = { code: 5 * 60, access: 60 * 60, refresh: 30 * 24 * 60 * 60 } as const;

export async function seal(kind: TokenKind, grant: Grant | CodeGrant): Promise<string> {
  return new EncryptJWT({ ...grant, k: kind })
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .setIssuedAt()
    .setAudience(AUDIENCE)
    .setExpirationTime(`${TTL[kind]}s`)
    .encrypt(encKey());
}

/** The grant inside a token, or null when it's not ours, expired, of another kind, or older than MCP_TOKENS_NOT_BEFORE. */
export async function unseal<T extends Grant = Grant>(kind: TokenKind, token: string | null | undefined): Promise<T | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtDecrypt(token, encKey(), { audience: AUDIENCE });
    if (payload.k !== kind) return null;
    if ((payload.iat ?? 0) < tokensNotBefore()) return null;
    if (typeof payload.uid !== "string" || typeof payload.rt !== "string" || typeof payload.cid !== "string") return null;
    return payload as unknown as T;
  } catch {
    return null;
  }
}

// ---------- Client registration (stateless) ----------

export interface ClientInfo {
  redirectUris: string[];
  name: string;
}

/** A client id is a signed note of the client's redirect URIs, so registering needs no database. */
export async function issueClientId(info: ClientInfo): Promise<string> {
  return new SignJWT({ ru: info.redirectUris, n: info.name.slice(0, 80) })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setAudience(`${AUDIENCE}:client`)
    .sign(signKey());
}

export async function readClientId(clientId: string | null | undefined): Promise<ClientInfo | null> {
  if (!clientId) return null;
  try {
    const { payload } = await jwtVerify(clientId, signKey(), { audience: `${AUDIENCE}:client` });
    const ru = Array.isArray(payload.ru) ? payload.ru.filter((u): u is string => typeof u === "string") : [];
    return { redirectUris: ru, name: typeof payload.n === "string" ? payload.n : "Claude" };
  } catch {
    return null;
  }
}

// ---------- PKCE ----------

/** True when the verifier hashes (SHA-256, base64url) to the challenge. */
export function pkceMatches(verifier: string, challenge: string): boolean {
  if (!/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier)) return false;
  const hashed = Buffer.from(createHash("sha256").update(verifier).digest("base64url"));
  const expected = Buffer.from(challenge);
  return hashed.length === expected.length && timingSafeEqual(hashed, expected);
}
