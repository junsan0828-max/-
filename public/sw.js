const CACHE = "fitstep-posture-v2";
const ASSETS = ["/posture", "/posture/", "/icon-192.png", "/icon-512.png"];
// 로그인이 필요한 페이지는 기기에 저장하지 않습니다 (오프라인·로그아웃 후에도 보이지 않도록)
const PRIVATE = ["/naf", "/admin", "/motion-pro"];
const isPrivate = (url) => {
  const p = decodeURIComponent(new URL(url).pathname).toLowerCase();
  return PRIVATE.some((x) => p === x || p.startsWith(x + "/"));
};

self.addEventListener("install", e =>
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()))
);
self.addEventListener("activate", e =>
  e.waitUntil(caches.keys().then(keys =>
    Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
  ).then(() => self.clients.claim()))
);
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET") return;
  if (isPrivate(e.request.url)) return;
  e.respondWith(
    fetch(e.request).then(res => {
      const cc = res.headers.get("Cache-Control") || "";
      if (res.ok && !/no-store/i.test(cc)) {
        const clone = res.clone();
        caches.open(CACHE).then(c => c.put(e.request, clone));
      }
      return res;
    }).catch(() => caches.match(e.request))
  );
});
