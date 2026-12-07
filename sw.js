const CACHE_NAME = "debloat-pwa-v1";

self.addEventListener("install", (event) => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  // Keep network behavior unchanged while satisfying the PWA service-worker requirement.
  event.respondWith(fetch(event.request));
});
