// 讓日記可以離線打開，並顯示用膳提醒
const MODEL = "ym-model-1"; // 摳圖模型 3MB，換版時不重抓
const V = "ym-20261230-0034-abcb5ee9", SHELL = ["./", "config.js", "backend.js", "vendor/supabase.js", "manifest.webmanifest", "icons/icon-192.png", "icons/badge.png"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(V).then((c) => c.addAll(SHELL.map((x) => new Request(x, { cache: "no-cache" })))).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((x) => x !== V && x !== MODEL && x.startsWith("ym-")).map((x) => caches.delete(x)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url); if (e.request.method !== "GET" || u.origin !== location.origin || !u.href.startsWith(self.registration.scope)) return;
  if (u.pathname.endsWith("version.txt")) return;
  const key = e.request.mode === "navigate" ? "./" : e.request;
  // 先抓新的，抓不到才用存好的；模型檔很大，抓過就不再抓
  if (u.pathname.endsWith("subject-model.json")) return e.respondWith(caches.open(MODEL).then(async (c) => (await c.match(key)) ?? fetch(e.request).then((r) => { if (r.ok) c.put(key, r.clone()); return r; })));
  e.respondWith(fetch(e.request.url, { cache: "no-cache" }).then((r) => { if (r.ok) { const k = r.clone(); caches.open(V).then((c) => c.put(key, k)); } return r; }).catch(() => caches.match(key).then((r) => r ?? Response.error())));
});
self.addEventListener("push", (e) => {
  let d = {}; try { d = e.data.json(); } catch {}
  e.waitUntil(self.registration.showNotification(d.title || "該用膳了", { body: d.body || "", tag: d.tag, icon: "icons/icon-192.png", badge: "icons/badge.png" }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((w) => (w[0] ? w[0].focus() : self.clients.openWindow("./"))));
});
