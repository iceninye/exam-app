// sw.js — Offline-First Cache-First + Stale-While-Revalidate Service Worker

const CACHE_NAME = 'mtr-millionaire-v6';
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon.svg',
  './css/style.css',
  './js/app.js',
  './js/db.js',
  './js/store.js',
  './js/engine.js',
  './js/ui.js',
  './js/db_ui.js',
  './js/sound.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

function revalidateInBackground(request) {
  return fetch(request)
    .then((res) => {
      if (res && res.ok) {
        const copy = res.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
      }
      return res;
    })
    .catch(() => null);
}

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  // Navigation requests (./, ./index.html, ./index.html?anything):
  // Cache-First with background revalidation, falling back to cached ./index.html
  if (event.request.mode === 'navigate') {
    event.respondWith(
      caches.match(event.request, { ignoreSearch: true }).then((cached) => {
        if (cached) {
          event.waitUntil(revalidateInBackground(event.request));
          return cached;
        }
        return revalidateInBackground(event.request).then(
          (networkRes) =>
            networkRes ||
            caches.match('./index.html', { ignoreSearch: true }) ||
            caches.match('./', { ignoreSearch: true })
        );
      })
    );
    return;
  }

  // Same-origin static assets (.js, .css, .webmanifest, icons):
  // Cache-First with background Stale-While-Revalidate
  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then((cached) => {
      if (cached) {
        event.waitUntil(revalidateInBackground(event.request));
        return cached;
      }
      return revalidateInBackground(event.request);
    })
  );
});
