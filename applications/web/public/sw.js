/* ═══════════════════════════════════════════════════════════════════
   سيلينا — Service Worker (V26-8) — مينيمال وآمن
   • الإصدار: selena-v1
   • تجاهل كامل: أي طلب غير GET + مسارات /selena/api (بوابة هيرمس)
     + أي طلب فيه ترويسة XTransformPort → الشبكة فقط، الكاش ممنوع
     يخنق الـAPI.
   • التنقّل (navigation): network-first مع fallback لـ"/" من الكاش.
   • الأصول الثابتة (/icons/ و _next/static/): cache-first + تحديث
     بالخلفية (stale-while-revalidate-like).
   ═══════════════════════════════════════════════════════════════════ */
const CACHE = "selena-v1";
const PRECACHE = ["/", "/manifest.webmanifest", "/icons/icon-192.png", "/icons/icon-512.png"];

self.addEventListener("install", (event) => {
  // تسبيه بسيط: precache بلا فشل لو أي ملف مش متاح
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) =>
        Promise.allSettled(PRECACHE.map((url) => cache.add(url).catch(() => undefined)))
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  // مسح أي كاش قديم ثم السيطرة على العملاء فورًا
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function isStaticAsset(pathname) {
  return pathname.startsWith("/icons/") || pathname.startsWith("/_next/static/");
}

self.addEventListener("fetch", (event) => {
  const req = event.request;

  // غير GET → شبكة فقط (ممنوع الكاش يخنق POST/PUT/DELETE أو الـAPI)
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // بوابة سيلينا/هيرمس + ترويسة تحويل البورت → شبكة فقط دايمًا
  if (url.pathname.startsWith("/selena/api") || req.headers.has("XTransformPort")) return;

  // التنقّل: network-first مع fallback لـ"/" من الكاش
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches
            .open(CACHE)
            .then((cache) => cache.put("/", copy))
            .catch(() => undefined);
          return res;
        })
        .catch(() =>
          caches.match("/").then((cached) => cached || new Response("سيلينا غير متصلة", {
            status: 503,
            headers: { "Content-Type": "text/plain; charset=utf-8" },
          }))
        )
    );
    return;
  }

  // أصول ثابتة: cache-first مع تحديث بالخلفية
  if (isStaticAsset(url.pathname)) {
    event.respondWith(
      caches.match(req).then((cached) => {
        const refresh = fetch(req)
          .then((res) => {
            if (res && res.ok) {
              const copy = res.clone();
              caches
                .open(CACHE)
                .then((cache) => cache.put(req, copy))
                .catch(() => undefined);
            }
            return res;
          })
          .catch(() => cached);
        return cached || refresh;
      })
    );
  }
  // أي حاجة تانية: السلوك الافتراضي للشبكة (مفيش respondWith)
});
