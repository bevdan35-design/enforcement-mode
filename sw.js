/* Enforcement Mode service worker — caches the site shell for offline use.
   Bump CACHE when the shell files change so clients replace the old cache. */
const CACHE = "enforcement-mode-pwa-v7";
const CACHE_PREFIX = "enforcement-mode-pwa-";
const SHELL = [
  "./",
  "./index.html",
  "./app.html",
  "./app/",
  "./app/index.html",
  "./css/styles.css",
  "./css/luxury.css",
  "./js/app.js",
  "./js/pwa.js",
  "./js/vendor/pdf-lib.min.js",
  "./js/studio-ai.js",
  "./js/vault-db.js",
  "./js/vault.js",
  "./vault/",
  "./vault/index.html",
  "./css/vault.css",
  "./css/studio-ai.css",
  "./assets/blank-record.json",
  "./manifest.webmanifest",
  "./assets/mark.svg",
  "./assets/icon-192.png",
  "./assets/icon-512.png",
  "./assets/icon-512-maskable.png",
  "./assets/apple-touch-icon.png",
  "./assets/favicon-32.png",
  "./assets/og-image.png",
  "./assets/photos/creator-desk-640.jpg",
  "./assets/photos/creator-desk-1080.jpg",
  "./assets/photos/camera-folders-640.jpg",
  "./assets/photos/camera-folders-1080.jpg",
  "./assets/photos/bts-wall-sign-640.jpg",
  "./assets/photos/bts-wall-sign-1080.jpg",
  "./assets/photos/bt-studios-mark-160.jpg",
  "./fonts/cormorant-garamond-latin-wght-normal.woff2",
  "./fonts/cormorant-garamond-latin-wght-italic.woff2",
  "./fonts/cormorant-garamond-latin-ext-wght-normal.woff2",
  "./fonts/cormorant-garamond-latin-ext-wght-italic.woff2",
  "./fonts/karla-latin-wght-normal.woff2",
  "./fonts/karla-latin-wght-italic.woff2",
  "./fonts/karla-latin-ext-wght-normal.woff2",
  "./fonts/karla-latin-ext-wght-italic.woff2",
  "./fonts/cinzel-latin-wght-normal.woff2",
  "./fonts/cinzel-latin-ext-wght-normal.woff2",
  "./fonts/jost-latin-wght-normal.woff2",
  "./fonts/jost-latin-ext-wght-normal.woff2",
  "./fonts/ibm-plex-mono-latin-400-normal.woff2",
  "./fonts/ibm-plex-mono-latin-500-normal.woff2",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        /* Only clear this site's own old caches; the on-device AI model cache must survive. */
        Promise.all(keys.filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE).map((key) => caches.delete(key)))
      )
      .then(() => self.clients.claim())
  );
});

function isHTML(request) {
  if (request.mode === "navigate") return true;
  const accept = request.headers.get("accept") || "";
  return accept.includes("text/html");
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (isHTML(request)) {
    event.respondWith(
      fetch(request, { cache: "no-cache" })
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() =>
          caches.match(request).then((cached) => cached || caches.match("./index.html"))
        )
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      });
    })
  );
});
