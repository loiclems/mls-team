/* Keeps the pages on the tablet, and sends the waiting forms when internet is back, even with the app closed. */
importScripts("config.js", "queue.js");
const CACHE = "mls-b2c8bec723", FILES = ["./", "config.js", "icon-192.png", "icon-512.png", "intervention.html", "logo.png", "manifest.webmanifest", "offline.js", "queue.js"];
self.addEventListener("install", e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, {cache: "reload"})))).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(l => Promise.all(l.filter(k => k.startsWith("mls-") && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async c =>
    await c.match(e.request.mode === "navigate" ? "./" : e.request, {ignoreSearch: true}) || fetch(e.request)));
});
self.addEventListener("sync", e => {
  if (e.tag === "mls-send") e.waitUntil(mlsFlush().then(r => { if (r.failed) throw r.failed; }));
});
