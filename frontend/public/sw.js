const cachePrefix = "farm2apt-shell-";
const assets = new URL(self.location.href).searchParams.getAll("asset");
const versionedAsset = /^\/assets\/[\w.-]+\.(?:js|css)$/;
const cacheName = cachePrefix + assets.join("|");
const shell = "/";
const publicFiles = [
  "/manifest.webmanifest", "/brand/logo-mark.png", "/brand/favicon.png", "/icon-192.png", "/icon-512.png",
  "/landing/farm.jpg", "/landing/produce.jpg", "/landing/community.jpg", "/landing/farmer.jpg", "/landing/hub.jpg", "/landing/inspection.jpg",
  "/landing/home-farm.jpg", "/landing/home-crates.jpg", "/landing/home-apartment.jpg", "/landing/home-farmer.jpg",
  "/landing/produce-mango.jpg", "/landing/produce-okra.jpg", "/landing/produce-tomato.jpg", "/landing/produce-pomegranate.jpg", "/landing/about-hub.jpg", "/landing/about-inspection.jpg", "/landing/join-basket.jpg", "/landing/availability-map.jpg",
];
const cachedFiles = new Set([...assets, ...publicFiles]);

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    if (!assets.length || assets.some((asset) => !versionedAsset.test(asset))) {
      throw new Error("The application release is missing its shell assets.");
    }
    const response = await fetch(shell, { cache: "reload", credentials: "omit" });
    if (!response.ok || !response.headers.get("Content-Type")?.includes("text/html")) {
      throw new Error("The application shell is unavailable.");
    }
    const html = await response.text();
    if (!assets.every((asset) => html.includes('"' + asset + '"'))) {
      throw new Error("The application shell changed during installation.");
    }
    const cache = await caches.open(cacheName);
    await cache.addAll([...cachedFiles].map((path) => new Request(path, { credentials: "omit", cache: "reload" })));
    const headers = new Headers(response.headers);
    for (const name of ["Content-Encoding", "Content-Length", "ETag", "Last-Modified"]) headers.delete(name);
    headers.set("Cache-Control", "no-store");
    const offlineHtml = html.replace(/<html(?=[\s>])/i, "<html data-offline-shell");
    await cache.put(shell, new Response(offlineHtml, { headers }));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith(cachePrefix) && key !== cacheName).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  if (request.mode === "navigate" && (url.pathname === shell || url.pathname.startsWith("/workspaces/"))) {
    event.respondWith(fetch(request).catch(async () => {
      const cache = await caches.open(cacheName);
      return await cache.match(shell) ?? Response.error();
    }));
  } else if (cachedFiles.has(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(cacheName);
      return await cache.match(url.pathname) ?? fetch(request);
    })());
  }
});
