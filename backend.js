// 把資料庫接成日記頁面用得懂的樣子，並處理登入、照片網址、提醒和離線
"use strict";
self.YM = (() => {
  const C = self.YM_CONFIG, el = (i) => document.getElementById(i), SPAN = 7 * 86400;
  const store = { get(k, d) { try { return JSON.parse(localStorage.getItem("ym-" + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem("ym-" + k, JSON.stringify(v)); } catch {} }, del(k) { try { localStorage.removeItem("ym-" + k); } catch {} } };
  const sb = C.url && C.key ? supabase.createClient(C.url, C.key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } }) : null;
  const BUILD = document.querySelector("meta[name=build]")?.content ?? ""; let role = "", open, held = 0;
  const ready = new Promise((r) => (open = r));

  /* ---- 登入 ---- */
  const say = (t) => { el("lmsg").textContent = t; };
  async function enter() {
    const { data, error } = await sb.rpc("my_role");
    if (error) throw error;
    if (!data) { await sb.auth.signOut({ scope: "local" }); throw { status: 403 }; }
    role = data; store.set("who", role); el("login").hidden = true; open();
  }
  async function boot() {
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
    if (!sb) { el("login").hidden = false; el("lform").hidden = true; return say("還沒接上資料庫。"); }
    const { data } = await sb.auth.getSession().catch(() => ({ data: {} }));
    if (data?.session) {
      try { return await enter(); } catch (e) {
        if (e?.status !== 403 && store.get("who", "")) { role = store.get("who", ""); return open(); } // 離線也能看上次的紀錄
      }
    }
    el("login").hidden = false;
    const pre = store.get("who", ""); if (pre) el("r-" + pre).checked = true;
  }
  function form() {
    el("code").oninput = (e) => { const v = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12); e.target.value = v.match(/.{1,4}/g)?.join("-") ?? ""; };
    el("lform").onsubmit = async (e) => {
      e.preventDefault(); const who = el("lform").who.value, code = el("code").value.replace(/-/g, "");
      if (!who) return say("先選你是誰。"); if (code.length < 12) return say("腰牌碼有 12 個字。");
      el("lgo").disabled = true; say("正在驗腰牌");
      try {
        const { error } = await sb.auth.signInWithPassword({ email: who + "@diary.invalid", password: code });
        if (error) throw error; el("code").value = ""; await enter();
      } catch (x) { say(x?.status === 400 ? "腰牌碼不對，再看一次。" : x?.status === 429 ? "試太多次了，過幾分鐘再來。" : x?.status === 403 ? "這塊腰牌不在名冊上。" : "連不上，檢查一下網路。"); }
      el("lgo").disabled = false;
    };
  }

  /* ---- 照片：私人空間要用有期限的網址，先批次換好 ---- */
  const urls = store.get("urls", {}), pic = (id) => (urls[id]?.[1] > Date.now() / 1000 ? urls[id][0] : "");
  const ids = (d) => [...(Array.isArray(d?.p) ? d.p : []), ...Object.values(d?.c && typeof d.c === "object" ? d.c : {})].filter((x) => typeof x === "string" && /^[\w-]{20,80}$/.test(x));
  async function sign(list) {
    const want = [...new Set(list)].filter((id) => !(urls[id]?.[1] > Date.now() / 1000 + 86400));
    for (let i = 0; i < want.length; i += 200) {
      const { data } = await sb.storage.from("photos").createSignedUrls(want.slice(i, i + 200), SPAN).catch(() => ({}));
      for (const x of data ?? []) if (x.signedUrl) urls[x.path] = [x.signedUrl, Math.floor(Date.now() / 1000) + SPAN];
    }
    if (want.length) store.set("urls", urls);
  }
  const wrap = (e) => ({ code: e?.code === "42501" || e?.status === 403 || e?.statusCode === "403" ? "invalid_argument" : "unavailable", message: e?.message ?? "" });
  const assets = {
    async upload(blob, o = {}) {
      const id = crypto.randomUUID(), { error } = await sb.storage.from("photos").upload(id, blob, { contentType: o.type || blob.type, cacheControl: "31536000" });
      if (error) throw { code: /size|large/i.test(error.message) ? "too_large" : /quota|exceed/i.test(error.message) ? "quota_or_state" : "store_unavailable", message: error.message };
      await sign([id]); return { id, url: pic(id), sizeBytes: blob.size, contentType: blob.type };
    },
    async delete(id) { const { error } = await sb.storage.from("photos").remove([id]); if (error) throw wrap(error); delete urls[id]; store.set("urls", urls); return { deleted: true }; },
  };

  /* ---- 膳檔：全部抓一份在記憶體，靠即時更新保持同步 ---- */
  let docs = store.get("docs", null), live = false, watching = false; const subs = new Set(), stamp = {};
  const tell = () => { store.set("docs", docs); for (const f of subs) f(); };
  async function pull() {
    const t0 = Date.now(), all = {};
    for (let i = 0; ; i += 1000) {
      const { data, error } = await sb.from("docs").select("path,data").order("path", { ascending: false }).range(i, i + 999);
      if (error) throw error; for (const r of data) all[r.path] = r.data; if (data.length < 1000) break;
    }
    for (const [p, [t, v]] of Object.entries(stamp)) if (t > t0) { if (v) all[p] = v; else delete all[p]; } // 剛寫的不被舊資料蓋掉
    await sign(Object.values(all).flatMap(ids)); docs = all; live = true; tell();
  }
  function watch() {
    if (watching) return; watching = true;
    const again = () => pull().catch(() => setTimeout(again, 8000)); again();
    sb.channel("docs").on("postgres_changes", { event: "*", schema: "public", table: "docs" }, async (m) => {
      const path = m.new?.path ?? m.old?.path; if (!path || !docs) return;
      if (m.eventType === "DELETE") delete docs[path]; else { await sign(ids(m.new.data)); docs[path] = m.new.data; } tell();
    }).subscribe();
    document.addEventListener("visibilitychange", () => { if (!document.hidden) pull().catch(() => {}); });
    addEventListener("online", () => pull().catch(() => {}));
  }
  const snap = (id, v) => ({ id, exists: !!v, data: () => v, metadata: { fromCache: !live, hasPendingWrites: false } });
  const on = (f) => { const g = () => docs && f(); subs.add(g); g(); watch(); return () => subs.delete(g); };
  const db = {
    doc: (path) => ({
      async set(v) { const { error } = await sb.from("docs").upsert({ path, data: v }); if (error) throw wrap(error); const c = JSON.parse(JSON.stringify(v)); stamp[path] = [Date.now(), c]; (docs ??= {})[path] = c; tell(); },
      async delete() { const { error } = await sb.from("docs").delete().eq("path", path); if (error) throw wrap(error); stamp[path] = [Date.now(), null]; if (docs) delete docs[path]; tell(); },
      onSnapshot: (f) => on(() => f(snap(path.split("/")[1], docs[path]))),
    }),
    collection(c) {
      const q = { orderBy: () => q, limit: () => q, onSnapshot: (f) => on(() => f({ docs: Object.keys(docs).filter((p) => p.startsWith(c + "/")).map((p) => snap(p.slice(c.length + 1), docs[p])), metadata: { fromCache: !live } })) };
      return q;
    },
  };
  const user = { isOwner: async () => role !== "king", can: async () => true };
  self.claude = { use: async (n) => ({ db, assets, user })[n] ?? null };

  /* ---- 用膳提醒 ---- */
  const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const canPush = () => "serviceWorker" in navigator && "PushManager" in self && "Notification" in self;
  const installed = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  async function reminding() { if (!canPush() || Notification.permission !== "granted") return false; return !!(await (await navigator.serviceWorker.ready).pushManager.getSubscription()); }
  async function remind(want) {
    if (!canPush()) return installed() ? "這支手機不支援提醒。" : "要先加到主畫面，再從圖示打開，才能開提醒。";
    const reg = await navigator.serviceWorker.ready, old = await reg.pushManager.getSubscription();
    if (!want) { if (old) { await sb.from("push_subs").delete().eq("endpoint", old.endpoint); await old.unsubscribe(); } return "提醒關掉了。"; }
    if ((await Notification.requestPermission()) !== "granted") return "手機擋住通知了，到設定裡打開。";
    const { data: key } = await sb.rpc("vapid_public"); if (!key) return "提醒還沒設定好，晚點再試。";
    const s = (old ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) }))).toJSON();
    const { error } = await sb.from("push_subs").upsert({ endpoint: s.endpoint, keys: s.keys }); if (error) return "沒有開成功，請再試一次。";
    return role === "king" ? "提醒開好了：9:00、12:30、18:30 還沒打卡就會通知你。" : "提醒開好了：皇上 14:00、20:30 還沒吃就會通知你。";
  }
  async function logout() { await remind(false).catch(() => {}); await sb.auth.signOut({ scope: "local" }); for (const k of ["docs", "urls", "gate"]) store.del(k); location.reload(); }

  /* ---- 從舊日記搬進來 ---- */
  async function bring(file, step) {
    const j = JSON.parse(await file.text()); if (j.kind !== "yongshan-export") throw Error("格式不對");
    const map = {}, P = Object.entries(j.photos ?? {}); let n = 0;
    for (const [id, p] of P) { step(`搬照片 ${++n}／${P.length}`); const b = new Blob([Uint8Array.from(atob(p.data), (c) => c.charCodeAt(0))], { type: p.type }); map[id] = (await assets.upload(b)).id; }
    for (const [path, d] of Object.entries(j.docs)) {
      if (docs?.[path]) continue; const v = { ...d };
      if (v.p) v.p = v.p.map((x) => map[x]).filter(Boolean);
      if (v.c) v.c = Object.fromEntries(Object.entries(v.c).map(([a, b]) => [map[a], b === "no" ? b : map[b]]).filter((x) => x[0] && x[1]));
      await db.doc(path).set(v);
    }
    return `搬好了，${Object.keys(j.docs).length} 筆紀錄、${P.length} 張照片。`;
  }
  /* ---- 自動更新：主畫面的 App 會凍結在背景，所以每次回到前景都問一次有沒有新版 ---- */
  let asking = false;
  const idle = () => !held && !document.querySelector("dialog[open], .add.busy") && !document.activeElement?.matches?.("input, textarea");
  async function fresh() {
    if (asking || !BUILD || document.hidden) return; asking = true;
    try {
      const r = await fetch("version.txt", { cache: "no-store" }), v = r.ok ? (await r.text()).trim() : "";
      if (v && v !== BUILD) {
        const [was, at] = store.get("tried", []); if (was === v && Date.now() - at < 60000) return; // 新檔還沒到齊就先等，避免一直重新載入
        const go = async () => { store.set("tried", [v, Date.now()]); await (await navigator.serviceWorker?.getRegistration())?.update().catch(() => {}); location.reload(); };
        if (idle()) return await go();
        const b = el("newver"); b.hidden = false; b.onclick = go;
      }
    } catch {} finally { asking = false; }
  }
  document.addEventListener("visibilitychange", fresh); addEventListener("pageshow", fresh); addEventListener("online", fresh); setInterval(fresh, 120000);

  addEventListener("DOMContentLoaded", () => { form(); boot(); setTimeout(fresh, 1500); const m = BUILD.match(/^\d{4}(\d\d)(\d\d)-(\d\d)(\d\d)/); if (m) el("ver").textContent = `版本 ${+m[1]}/${+m[2]} ${m[3]}:${m[4]}，有新版會自動換上`; });
  return { hold: (n) => { held = Math.max(0, held + n); }, ready, pic, remind, reminding, canPush, installed, logout, bring, role: () => role, empty: () => live && !Object.keys(docs ?? {}).some((p) => p.startsWith("meals/")) };
})();
