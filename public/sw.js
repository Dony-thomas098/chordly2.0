const CACHE_NAME = 'chordly-studio-v4';
const NAV_TIMEOUT_MS = 4000;
const PRECACHE_ROUTES = ['/', '/library', '/favorites', '/bookmarks', '/tools'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.allSettled(
          PRECACHE_ROUTES.map((route) =>
            fetch(route)
              .then((res) => (res.ok ? cache.put(route, res) : undefined))
              .catch(() => {})
          )
        )
      )
      .finally(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

function fetchWithTimeout(request, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(request, { signal: controller.signal }).finally(() => clearTimeout(timer));
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never intercept API calls, auth callbacks, SSE streams, or Next.js dev HMR
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/auth/') ||
    url.pathname.startsWith('/_next/webpack-hmr')
  ) {
    return;
  }

  // Network-first with fast timeout for page navigations so weak mobile connections fall back quickly
  if (request.mode === 'navigate') {
    event.respondWith(
      fetchWithTimeout(request, NAV_TIMEOUT_MS)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return response;
        })
        .catch(async () => {
          const cached =
            (await caches.match(request)) ||
            (await caches.match(url.pathname)) ||
            (await caches.match('/'));
          if (cached) return cached;
          return new Response(
            '<!doctype html><html><body style="font-family:sans-serif;padding:2rem;text-align:center;background:#f0efcf;color:#171717"><h2>Offline</h2><p>Unable to reach Chordly Studio. Check your connection and try again.</p><button onclick="location.reload()" style="padding:10px 18px;border:2px solid #171717;background:#d7ed79;font-weight:700;border-radius:8px">Retry</button></body></html>',
            { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
          );
        })
    );
    return;
  }

  // Cache-first for hashed static chunks & app icons
  if (
    url.pathname.startsWith('/_next/static/') ||
    url.pathname.startsWith('/assets/') ||
    url.pathname.startsWith('/pwa-icon-') ||
    url.pathname === '/pwa-maskable-512.png' ||
    url.pathname === '/icon.png' ||
    url.pathname === '/favicon.ico'
  ) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request)
          .then((response) => {
            if (response && response.ok) {
              const copy = response.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
            }
            return response;
          })
          .catch(() => new Response('', { status: 504 }));
      })
    );
  }
});
