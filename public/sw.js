// Service worker for the installed app. It caches nothing: every page and all data come live from the
// network, so nobody ever sees stale numbers. It shows a friendly page when the phone is offline, and chat notifications.
const OFFLINE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline · Fyntric ERP</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:system-ui,sans-serif;background:#f3f6fb;color:#0b1033;text-align:center;padding:24px}
@media(prefers-color-scheme:dark){body{background:#04051a;color:#e8ebff}}button{margin-top:16px;padding:10px 18px;border:0;border-radius:10px;background:#0b5bd3;color:#fff;font-size:15px}</style></head>
<body><div><h1 style="font-size:20px">You're offline</h1><p>Fyntric ERP needs an internet connection. Check your connection and try again.</p><button onclick="location.reload()">Try again</button></div></body></html>`;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(fetch(event.request).catch(() => new Response(OFFLINE, { headers: { "Content-Type": "text/html; charset=utf-8" } })));
});

// Chat notifications sent by the server (web push). Skipped while the app is open and in front:
// the page shows its own popup then.
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      if (windows.some((w) => w.focused && w.visibilityState === "visible")) return;
      await self.registration.showNotification(data.title || "Fyntric ERP", {
        body: data.body || "New message",
        tag: data.tag || "chat",
        renotify: true,
        icon: "/icon-192.png",
        badge: "/icon-192.png",
        data: { url: data.url || "/chat" },
      });
    })(),
  );
});

// Tapping a notification opens the chat, reusing an open app window when there is one.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || "/chat", self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const w of windows) {
        if (new URL(w.url).origin !== self.location.origin) continue;
        await w.focus();
        w.postMessage({ type: "open", url });
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});
