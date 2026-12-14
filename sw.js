// 1. PWA Caching (Makes the app installable and fast)
const CACHE_NAME = 'debloat-v14';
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
  '/style-v2.css',
  '/app.js',
  '/pwa-install.js',
  '/account.js',
  '/scan-store.js',
  '/supabase-config.js',
  '/supabase-client.js',
  '/exercise-engine.js',
  '/guided-scan.js',
  '/voice-coach.js',
  '/manifest.json',
  '/assets/icon-192x192.png?v=2',
  '/assets/icon-512x512.png?v=2',
  '/assets/logo.svg'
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
  // Only intercept GET requests for our own domain
  if (event.request.method !== 'GET' || !event.request.url.startsWith(self.location.origin)) {
    return;
  }
  // Network-first for page navigations so an installed PWA always picks up new
  // HTML, titles, and the manifest instead of serving a stale cached page.
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy)).catch(() => {});
          return response;
        })
        .catch(() => caches.match(event.request).then((cached) => cached || caches.match('/index.html')))
    );
    return;
  }
  event.respondWith(
    caches.match(event.request).then((response) => {
      return response || fetch(event.request);
    })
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