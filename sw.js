const CACHE = "orbita-v22-arcade-ggpo-fullscreen-controls";

const SHELL = [
  "./",
  "./index.html",
  "./styles.css?v=10",
  "./app.js",
  "./arcade.js",
  "./arcade-rtc.js",
  "./arcade-emulator.js",
  "./arcade.css?v=3",
  "./push.js",
  "./config.js",
  "./manifest.webmanifest",
  "./assets/orbita-logo.png",
  "./assets/icons/orbita-180.png",
  "./assets/icons/orbita-192.png",
  "./assets/icons/orbita-512.png"
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(key => key !== CACHE)
          .map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const request = event.request;

  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith((async () => {
    const cached = await caches.match(request);

    const update = fetch(request).then(response => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(CACHE).then(cache => cache.put(request, copy));
      }
      return response;
    });

    if (cached) {
      event.waitUntil(update.catch(() => {}));
      return cached;
    }

    return update;
  })());
});