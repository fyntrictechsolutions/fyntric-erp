import { deleteDoc, doc, setDoc } from "firebase/firestore";
import { deviceName } from "@/lib/audit";
import { db } from "@/lib/firebase";

/**
 * Chat notifications when the app is closed or in the background ("web push"). Works in Chrome, Edge,
 * Firefox and Safari on computers, Chrome on Android, and on iPhone/iPad only in the app added to the
 * Home Screen (iOS 16.4 or later). The server sends them with the VAPID keys set in Vercel.
 */
const PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";

export type PushState = "unsupported" | "needs-install" | "not-configured" | "denied" | "on" | "off";

const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isStandalone = () =>
  window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

function keyBytes(base64: string): Uint8Array<ArrayBuffer> {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function deviceId(endpoint: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint));
  return [...new Uint8Array(hash)].slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function registration() {
  return (await navigator.serviceWorker.getRegistration("/")) ?? navigator.serviceWorker.register("/sw.js");
}

export async function pushState(): Promise<PushState> {
  if (typeof window === "undefined" || !("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)) {
    return typeof window !== "undefined" && isIos() && !isStandalone() ? "needs-install" : "unsupported";
  }
  if (!PUBLIC_KEY) return "not-configured";
  if (Notification.permission === "denied") return "denied";
  const reg = await navigator.serviceWorker.getRegistration("/");
  const sub = await reg?.pushManager.getSubscription();
  return sub && Notification.permission === "granted" ? "on" : "off";
}

/** Asks for permission and registers this browser for chat notifications. */
export async function enablePush(uid: string): Promise<PushState> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission === "denied" ? "denied" : "off";
  const reg = await registration();
  await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(PUBLIC_KEY) }));
  const json = sub.toJSON();
  await setDoc(doc(db(), "pushSubs", uid, "devices", await deviceId(sub.endpoint)), {
    endpoint: sub.endpoint,
    p256dh: json.keys?.p256dh ?? "",
    auth: json.keys?.auth ?? "",
    device: deviceName(),
    createdAt: Date.now(),
  });
  return "on";
}

export async function disablePush(uid: string): Promise<PushState> {
  const reg = await navigator.serviceWorker.getRegistration("/");
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    await deleteDoc(doc(db(), "pushSubs", uid, "devices", await deviceId(sub.endpoint))).catch(() => undefined);
    await sub.unsubscribe();
  }
  return "off";
}

/** Whether this browser gets push notifications (then the service worker shows them, not the page). */
export async function pushIsOn(): Promise<boolean> {
  return (await pushState().catch(() => "off")) === "on";
}

/** A system notification shown by the page itself (when the tab is open in the background and push is off). */
export async function showLocalNotification(title: string, body: string, url: string, tag: string) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const reg = "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration("/") : undefined;
  const options: NotificationOptions = { body, tag, icon: "/icon-192.png", badge: "/icon-192.png", data: { url } };
  if (reg) await reg.showNotification(title, options);
  else {
    const n = new Notification(title, options);
    n.onclick = () => {
      window.focus();
      window.location.href = url;
    };
  }
}
