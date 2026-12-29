// 到用膳時間還沒打卡，就推播提醒。由資料庫排程呼叫，帶著 x-cron-key 才會動。
import { newVapid, send } from "./push.js";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const KEY = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const api = async (path: string, body?: unknown) => {
  const r = await fetch(`${URL_}/rest/v1/${path}`, { method: body === undefined ? "GET" : "POST", headers: { apikey: KEY, ...(KEY.startsWith("sb_") ? {} : { Authorization: `Bearer ${KEY}` }), "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!r.ok) throw new Error(`${path} ${r.status}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
};
const NAME: Record<string, string> = { b: "早膳", l: "午膳", d: "晚膳" };

Deno.serve(async (req) => {
  try {
    let cfg = await api("rpc/remind_setup", {});
    if (!cfg.vapid_public) { const v = await newVapid(); cfg = await api("rpc/remind_setup", { pub: v.pub, priv: v.priv }); }
    if (req.headers.get("x-cron-key") !== cfg.cron_key) return new Response("no", { status: 403 });
    const { meal, who, test } = await req.json().catch(() => ({}));
    if (test === "setup") return Response.json({ ready: true });
    if (!NAME[meal] || !["king", "min"].includes(who)) return new Response("bad", { status: 400 });

    const day = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10); // 台北日期
    const done = await api(`docs?select=path&path=eq.meals/${day}-${meal}`);
    if (done.length) return Response.json({ skip: "已經記了" });
    const info = (await api("docs?select=data&path=eq.court/info"))[0]?.data ?? {}, title = String(info.who || "皇上").slice(0, 10);
    const msg = who === "king"
      ? { title: `該傳${NAME[meal]}了`, body: `${title}，御膳房已備妥，吃完記得打卡。` }
      : { title: `${title}還沒用${NAME[meal]}`, body: "請上奏催膳。" };
    const subs = await api("rpc/remind_targets", { who });
    let ok = 0;
    for (const s of subs) {
      const r = await send(s, { ...msg, tag: `${day}-${meal}`, meal }, { pub: cfg.vapid_public, priv: cfg.vapid_private }, URL_);
      if (r.ok) ok++; else if (r.status === 404 || r.status === 410) await api("rpc/remind_drop", { gone: s.endpoint });
    }
    return Response.json({ sent: ok, of: subs.length });
  } catch (e) { console.error(String(e)); return new Response("error", { status: 500 }); }
});
