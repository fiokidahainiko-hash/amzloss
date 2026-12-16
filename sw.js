// 1. PWA Caching (Makes the app installable and fast)
const CACHE_NAME = 'debloat-v17';
const ASSETS_TO_CACHE = [
  '/',
  '/index.html',
  '/survey.html',
  '/scan.html',
  '/results.html',
  '/account.html',
  '/privacy.html',
  '/terms.html',
  '/docs.html',
  '/style.css',
  '/style-v2.css?v=20261215-2',
  '/app.js',
  '/pwa-install.js',
  '/account.js',
  '/scan-store.js',
  '/cloud-consent.js',
  '/supabase-config.js',
  '/supabase-client.js',
  '/exercise-engine.js',
  '/guided-scan.js',
  '/voice-coach.js',
  '/manifest.json',
  '/assets/icon-192x192.png?v=2',
  '/assets/icon-512x512.png?v=2'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(ASSETS_TO_CACHE);
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  // Only intercept GET requests for our own domain
  if (request.method !== 'GET') {
    return;
  }
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    return;
  }
  // Network-first for page navigations so an installed PWA always picks up new
  // HTML, titles, and the manifest instead of serving a stale cached page.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          // Never store an auth redirect under the URL that was requested.
          if (response.ok && !response.redirected) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return response;
        })
        .catch(() =>
          caches.match(request)
            .then((cached) => cached || caches.match(request, { ignoreSearch: true }))
            .then((cached) => cached || caches.match('/index.html'))
        )
    );
    return;
  }
  // Network-first for stylesheets, scripts and other assets. Online visitors
  // always receive the current file. When the network is unavailable the
  // cached copy is used; ignoreSearch lets a versioned request (?v=...) use a
  // cached stylesheet even if only another versioned URL was precached.
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
        }
        return response;
      })
      .catch(() =>
        caches.match(request)
          .then((cached) => cached || caches.match(request, { ignoreSearch: true }))
          .then((cached) => cached || Response.error())
      )
  );
});

// 2. Push Notifications (Receives the push from Cloudflare)
self.addEventListener('push', function(event) {
  if (event.data) {
    const data = event.data.json();
    const options = {
      body: data.body,
      icon: '/assets/icon-192x192.png?v=2', // Make sure this icon exists!
      badge: '/assets/icon-192x192.png?v=2',
      data: { url: data.url || 'https://amzloss.com/results.html' }
    };
    event.waitUntil(self.registration.showNotification(data.title, options));
  }
});

// 3. Handle Clicking the Notification
self.addEventListener('notificationclick', function(event) {
  event.notification.close();
  event.waitUntil(
    clients.matchAll({ type: 'window' }).then(windowClients => {
      // If the app is already open, focus it. Otherwise, open a new window.
      for (var i = 0; i < windowClients.length; i++) {
        var client = windowClients[i];
        if (client.url === event.notification.data.url && 'focus' in client) {
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(event.notification.data.url);
      }
    })
  );
});
