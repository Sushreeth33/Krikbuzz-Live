/// <reference lib="webworker" />
import { clientsClaim } from "workbox-core";
import {
  precacheAndRoute,
  cleanupOutdatedCaches,
  matchPrecache,
} from "workbox-precaching";

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
};

clientsClaim();
cleanupOutdatedCaches();

// Precache only the built app shell. Never cache /api/health, /api/*, or /ws.
precacheAndRoute(self.__WB_MANIFEST, {
  ignoreURLParametersMatching: [/^matchId$/],
});

// Ensure offline navigations with query strings (e.g., `/?matchId=sandbox`)
// resolve cleanly to the cached `index.html` app shell.
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.mode !== "navigate") return;

  const url = new URL(req.url);
  if (url.pathname.startsWith("/api/") || url.pathname === "/ws") return;

  event.respondWith(
    fetch(req).catch(async () => {
      const cached = await matchPrecache("/index.html");
      return cached ?? (await matchPrecache("index.html")) ?? Response.error();
    }),
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    void self.skipWaiting();
  }
});

self.addEventListener("push", (event) => {
  if (!event.data) return;

  let data: {
    title?: string;
    body?: string;
    tag?: string;
    icon?: string;
    badge?: string;
    url?: string;
  } = {};

  try {
    data = event.data.json() as typeof data;
  } catch {
    data = { title: "Krikbuzz Live", body: event.data.text() };
  }

  const title = data.title ?? "Krikbuzz Live";
  const options: NotificationOptions = {
    body: data.body ?? "Match update available.",
    tag: data.tag ?? "krikbuzz-wicket",
    icon: data.icon ?? "/icon-192.png",
    badge: data.badge ?? "/badge-96.png",
    data: { url: data.url ?? "/" },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl =
    (event.notification.data as { url?: string } | undefined)?.url ?? "/";

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((windowClients) => {
        for (const client of windowClients) {
          if ("navigate" in client && "focus" in client) {
            void client.navigate(targetUrl);
            return client.focus();
          }
          if ("focus" in client) {
            return client.focus();
          }
        }
        return self.clients.openWindow(targetUrl);
      }),
  );
});
