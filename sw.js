"use strict";

/* StudyArena service worker.
   Strategy: network-first for pages and app code so updates and invite
   links stay fresh, cache as an offline fallback. Firebase traffic and
   other cross-origin requests are never cached. */

const CACHE_NAME = "studyarena-live5";
const APP_SHELL = [
  "./",
  "./index.html",
  "./styles.css?v=live5",
  "./app.js?v=live5",
  "./firebase-config.js?v=live5",
  "./manifest.webmanifest",
  "./icon.svg"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);

  // Never cache Firebase or any cross-origin traffic. Live rooms always
  // talk to the network directly.
  if (url.origin !== self.location.origin) return;

  const isNavigation = request.mode === "navigate";
  const isAppCode = /\.(?:html|js|css|webmanifest)$/.test(url.pathname);

  if (isNavigation || isAppCode) {
    // Network-first: fresh page and code when online (invite links with
    // ?room=CODE keep working), cached shell when offline.
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(isNavigation ? "./index.html" : request, copy);
            });
          }
          return response;
        })
        .catch(() => caches.match(isNavigation ? "./index.html" : request, { ignoreSearch: true }))
    );
    return;
  }

  // Static assets such as icons: cache-first, then network.
  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      });
    })
  );
});
