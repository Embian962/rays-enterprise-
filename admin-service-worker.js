const ADMIN_CACHE = "rays-admin-shell-v33";
const ADMIN_SHELL = ["/admin", "/admin.html", "/admin.css", "/admin-ui.js", "/admin-shop.js", "/admin-orders.js", "/admin-customers.js", "/admin-account.js", "/admin-shop.css", "/logo-clear.webp", "/logo-soft.webp", "/fonts/figtree.woff2", "/admin.js", "/admin-products.js", "/admin-login.js", "/admin-documents.js", "/admin-access.js", "/api-config.js", "/rays-enterprise-logo-new.jpg", "/admin-manifest.json", "/admin-pwa.js"];
const ADMIN_PATHS = new Set(ADMIN_SHELL);
self.addEventListener("install", event => {
  event.waitUntil(caches.open(ADMIN_CACHE).then(cache => cache.addAll(ADMIN_SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== ADMIN_CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
// Network first, so a new admin release reaches the phone as soon as it is
// online; the cached copy is only used offline. Only admin files are handled:
// the customer shop shares this origin and must never be served from here.
self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !ADMIN_PATHS.has(url.pathname)) return;
  const cacheKey = request.mode === "navigate" ? "/admin.html" : url.pathname;
  event.respondWith(
    fetch(request)
      .then(response => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(ADMIN_CACHE).then(cache => cache.put(cacheKey, copy));
        }
        return response;
      })
      .catch(() => caches.match(cacheKey))
  );
});
