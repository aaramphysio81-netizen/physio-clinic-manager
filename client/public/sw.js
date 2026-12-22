// Minimal service worker: makes the app installable and keeps the shell
// available offline. API calls are never cached — patient data must always be
// fresh, and a stale bill is worse than an error.
const CACHE = "physio-shell-v2";
const SHELL = [
  "/",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png",
  "/icons/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL).catch(() => undefined)).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Never cache the API or auth — always go to the network.
  if (url.pathname.startsWith("/api") || url.pathname.startsWith("/trpc")) return;

  // Navigations: network first, fall back to the cached shell when offline.
  if (req.mode === "navigate") {
    event.respondWith(
      caches.match("/").then((cachedShell) =>
        cachedShell
          ? Promise.race([
              fetch(req).then((res) => {
                if (res.ok) caches.open(CACHE).then((cache) => cache.put("/", res.clone())).catch(() => undefined);
                return res;
              }),
              new Promise((resolve) => setTimeout(() => resolve(cachedShell), 700)),
            ])
          : fetch(req).catch(() => Response.error()),
      ),
    );
    return;
  }

  // Static assets: cache first, then network (and cache what we fetch).
  event.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok && res.type === "basic") {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => undefined);
          }
          return res;
        }),
    ),
  );
});
