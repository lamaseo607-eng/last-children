/* Last Children 서비스 워커
 * - 게임 코드(index.html, main.js)는 항상 새 버전을 먼저 받아오고, 인터넷이 끊기면 저장해 둔 것으로
 * - 그림·소리는 저장해 둔 것을 바로 쓰고 뒤에서 새로 받아 둠 (다음 실행부터 반영)
 */
const CACHE = "lc-cache-v1";
const SHELL = ["./", "./index.html", "./styles.css", "./lib/phaser.min.js", "./manifest.webmanifest"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  const isAsset = url.pathname.includes("/asset/") || url.pathname.includes("/lib/");
  if (isAsset) {
    // 저장본 먼저 + 뒤에서 갱신
    e.respondWith(
      caches.open(CACHE).then((c) =>
        c.match(req).then((hit) => {
          const net = fetch(req)
            .then((res) => {
              if (res && res.ok) c.put(req, res.clone());
              return res;
            })
            .catch(() => hit);
          return hit || net;
        })
      )
    );
    return;
  }
  // 게임 코드·페이지: 새 버전 먼저
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok) caches.open(CACHE).then((c) => c.put(req, res.clone()));
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || caches.match("./index.html")))
  );
});
