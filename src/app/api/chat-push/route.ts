import { createRemoteJWKSet, jwtVerify } from "jose";
import webpush from "web-push";

const JWKS = createRemoteJWKSet(new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"));

const fail = (status: number, error: string) => Response.json({ error }, { status });

type Value = { stringValue?: string; integerValue?: string; arrayValue?: { values?: Value[] }; mapValue?: { fields?: Record<string, Value> } };
type Doc = { name?: string; fields?: Record<string, Value> };

const str = (v?: Value) => v?.stringValue ?? "";

// Only the browsers' own push services (Chrome/Edge/Android, Firefox, Safari/iPhone, Windows).
const PUSH_HOST = /^https:\/\/([\w-]+\.)*(fcm\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)\//;

/**
 * Sends push notifications for a new chat message to the chat's other members. The sender's Firebase
 * ID token is checked here, and the chat, the message and the members' devices are read from Firestore
 * with that same token, so the security rules apply: only a member can notify, and only about their own
 * message. Uses the VAPID keys in the NEXT_PUBLIC_VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY environment variables.
 */
export async function POST(req: Request) {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  if (!publicKey || !privateKey || !projectId) return fail(503, "Push notifications aren't set up.");

  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return fail(401, "Sign in again.");
  let uid: string;
  try {
    const { payload } = await jwtVerify(token, JWKS, { issuer: `https://securetoken.google.com/${projectId}`, audience: projectId });
    uid = String(payload.sub);
  } catch {
    return fail(401, "Session expired.");
  }

  const body = (await req.json().catch(() => ({}))) as { chatId?: string; messageId?: string };
  const chatId = String(body.chatId ?? "");
  const messageId = String(body.messageId ?? "");
  if (!/^[\w-]{1,200}$/.test(chatId) || !/^[\w-]{1,200}$/.test(messageId)) return fail(400, "Bad request.");

  const base = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents`;
  const get = async (path: string): Promise<Doc | null> => {
    const res = await fetch(`${base}/${path}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
    return res.ok ? ((await res.json()) as Doc) : null;
  };

  const [chat, message] = await Promise.all([get(`chats/${chatId}`), get(`chats/${chatId}/messages/${messageId}`)]);
  if (!chat?.fields || !message?.fields) return fail(403, "Not allowed.");
  if (str(message.fields.from) !== uid) return fail(403, "Not your message.");

  const members = (chat.fields.members?.arrayValue?.values ?? []).map(str).filter((m) => m && m !== uid);
  const isGroup = str(chat.fields.type) === "group";
  const fromName = str(message.fields.fromName) || "Someone";
  const fileName = str(message.fields.file?.mapValue?.fields?.name);
  const text = str(message.fields.text) || (fileName ? `📎 ${fileName}` : "New message");
  const payload = JSON.stringify({
    title: isGroup ? `${fromName} · ${str(chat.fields.name) || "Group"}` : fromName,
    body: text.length > 180 ? `${text.slice(0, 177)}…` : text,
    url: `/chat?c=${encodeURIComponent(chatId)}`,
    tag: `chat-${chatId}`,
  });

  webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:info@fyntrictech.co.in", publicKey, privateKey);
  let sent = 0;
  await Promise.all(
    members.map(async (m) => {
      const res = await fetch(`${base}/pushSubs/${m}/devices?pageSize=20`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
      if (!res.ok) return;
      const { documents = [] } = (await res.json()) as { documents?: Doc[] };
      await Promise.all(
        documents.map(async (d) => {
          const f = d.fields ?? {};
          const endpoint = str(f.endpoint);
          if (!PUSH_HOST.test(endpoint)) return;
          try {
            await webpush.sendNotification({ endpoint, keys: { p256dh: str(f.p256dh), auth: str(f.auth) } }, payload, { TTL: 6 * 3600, urgency: "high" });
            sent++;
          } catch {
            // Expired or removed subscription: the device turns notifications on again next time.
          }
        }),
      );
    }),
  );
  return Response.json({ ok: true, sent });
}
