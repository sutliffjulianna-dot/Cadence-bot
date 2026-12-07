// Member dashboard: text-a-code login and each member's own data. A member can only ever read
// rows whose member_phone is the phone in their signed session cookie.
const crypto = require("crypto");
const express = require("express");

const CODE_TTL_MS = 10 * 60 * 1000, SESSION_MS = 14 * 24 * 3600 * 1000;
const MAX_ATTEMPTS = 5, MAX_CODES_PER_15MIN = 3;
const COOKIE = "ff_session";

function normalizePhone(raw) {
  const d = String(raw || "").replace(/\D/g, "");
  if (d.length === 10) return "+1" + d;
  if (d.length === 11 && d[0] === "1") return "+" + d;
  return null;
}
const b64 = (b) => Buffer.from(b).toString("base64url");
function sign(secret, payload) { return crypto.createHmac("sha256", secret).update(payload).digest("base64url"); }
function makeSession(secret, phone, now = Date.now()) { const p = b64(JSON.stringify({ p: phone, e: now + SESSION_MS })); return p + "." + sign(secret, p); }
function readSession(secret, token, now = Date.now()) {
  if (typeof token !== "string") return null;
  const [p, s] = token.split(".");
  if (!p || !s) return null;
  const want = sign(secret, p);
  if (s.length !== want.length || !crypto.timingSafeEqual(Buffer.from(s), Buffer.from(want))) return null;
  try { const o = JSON.parse(Buffer.from(p, "base64url").toString()); return o && typeof o.p === "string" && o.e > now ? o.p : null; } catch { return null; }
}
const hashCode = (secret, phone, code) => crypto.createHmac("sha256", secret).update("code|" + phone + "|" + code).digest("hex");
function cookies(req) { const out = {}; String(req.headers.cookie || "").split(";").forEach((c) => { const i = c.indexOf("="); if (i > 0) out[c.slice(0, i).trim()] = decodeURIComponent(c.slice(i + 1).trim()); }); return out; }

function createMemberApp({ supabase, sendSms, secret, now = () => Date.now(), secureCookie = true }) {
  if (!secret) throw new Error("member app needs a secret");
  const router = express.Router();
  const hits = new Map(); // per-IP throttle for code requests and attempts
  const throttle = (ip, max) => { const t = now(), arr = (hits.get(ip) || []).filter((x) => t - x < 15 * 60 * 1000); arr.push(t); hits.set(ip, arr); return arr.length <= max; };

  router.use("/app/api", (req, res, next) => {
    res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "X-Content-Type-Options": "nosniff" });
    if (req.method !== "GET") { // block cross-site writes
      const o = req.headers.origin;
      if (o) { try { if (new URL(o).host !== req.headers.host) return res.status(403).json({ error: "Not allowed." }); } catch { return res.status(403).json({ error: "Not allowed." }); } }
      if (!/application\/json/.test(req.headers["content-type"] || "")) return res.status(415).json({ error: "Send JSON." });
    }
    next();
  });
  router.use("/app/api", express.json({ limit: "20kb" }));

  const setCookie = (res, token, maxAge) => res.append("Set-Cookie", `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(maxAge / 1000)}${secureCookie ? "; Secure" : ""}`);
  const who = (req) => readSession(secret, cookies(req)[COOKIE], now());
  const needLogin = (req, res, next) => { const p = who(req); if (!p) return res.status(401).json({ error: "Please log in." }); req.phone = p; next(); };

  router.post("/app/api/request-code", async (req, res) => {
    const phone = normalizePhone((req.body || {}).phone);
    if (!phone) return res.status(400).json({ error: "Enter the 10-digit mobile number you signed up with." });
    if (!throttle("rc|" + req.ip, 20)) return res.status(429).json({ error: "Too many tries. Please wait a few minutes." });
    const generic = { ok: true, message: "If that number is a FileFirm member, a code is on its way." };
    try {
      const { data: m } = await supabase.from("members").select("phone,opted_out").eq("phone", phone).maybeSingle();
      if (!m || m.opted_out) return res.json(generic);
      const since = new Date(now() - 15 * 60 * 1000).toISOString();
      const { data: recent } = await supabase.from("member_login_codes").select("id").eq("phone", phone).gte("created_at", since);
      if ((recent || []).length >= MAX_CODES_PER_15MIN) return res.json(generic);
      const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
      const ins = await supabase.from("member_login_codes").insert({ phone, code_hash: hashCode(secret, phone, code), expires_at: new Date(now() + CODE_TTL_MS).toISOString(), created_at: new Date(now()).toISOString() });
      if (ins.error) throw new Error(ins.error.message);
      await sendSms(phone, `Your FileFirm login code is ${code}. It expires in 10 minutes. Never share it with anyone.`);
    } catch (e) { console.error("[member] request-code:", e.message); }
    res.json(generic);
  });

  router.post("/app/api/verify", async (req, res) => {
    const phone = normalizePhone((req.body || {}).phone), code = String((req.body || {}).code || "").replace(/\D/g, "");
    const fail = () => res.status(400).json({ error: "That code didn't work. Check it and try again, or request a new one." });
    if (!phone || code.length !== 6) return fail();
    if (!throttle("v|" + req.ip, 30)) return res.status(429).json({ error: "Too many tries. Please wait a few minutes." });
    try {
      const { data: rows } = await supabase.from("member_login_codes").select("*").eq("phone", phone).eq("used", false).gte("expires_at", new Date(now()).toISOString());
      const row = (rows || []).sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0];
      if (!row || row.attempts >= MAX_ATTEMPTS) return fail();
      await supabase.from("member_login_codes").update({ attempts: row.attempts + 1 }).eq("id", row.id);
      const want = Buffer.from(row.code_hash), got = Buffer.from(hashCode(secret, phone, code));
      if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return fail();
      await supabase.from("member_login_codes").update({ used: true }).eq("id", row.id);
      setCookie(res, makeSession(secret, phone, now()), SESSION_MS);
      res.json({ ok: true });
    } catch (e) { console.error("[member] verify:", e.message); res.status(500).json({ error: "Something went wrong. Please try again." }); }
  });

  router.post("/app/api/logout", (req, res) => { setCookie(res, "", 0); res.json({ ok: true }); });

  router.get("/app/api/me", needLogin, async (req, res) => {
    try {
      const phone = req.phone;
      const { data: m } = await supabase.from("members").select("phone,first_name,business_name,state,entity_type,plan,plan_source,comp_until,subscription_status,opted_out").eq("phone", phone).maybeSingle();
      if (!m) { setCookie(res, "", 0); return res.status(401).json({ error: "Please log in." }); }
      const docsQ = await supabase.from("documents").select("id,doc_type,category,vendor,doc_date,amount_cents,due_date,summary,status,needs_review,media_type,source,media_url,created_at").eq("member_phone", phone);
      const dlQ = await supabase.from("deadlines").select("id,title,kind,due_date,amount_cents,status,note,completed_at").eq("member_phone", phone);
      const docs = (docsQ.data || []).sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, 200);
      const dls = (dlQ.data || []).filter((d) => d.status !== "dismissed").sort((a, b) => (a.due_date > b.due_date ? 1 : -1));
      const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k] === undefined ? null : o[k]]));
      const member = pick(m, ["phone", "first_name", "business_name", "state", "entity_type", "plan", "plan_source", "comp_until", "subscription_status"]);
      const documents = docs.map((x) => ({ ...pick(x, ["id", "doc_type", "category", "vendor", "doc_date", "amount_cents", "due_date", "summary", "status", "needs_review", "media_type", "source", "created_at"]), link: x.source === "link" && /^https:\/\//.test(x.media_url || "") ? x.media_url : null }));
      const deadlines = dls.map((x) => pick(x, ["id", "title", "kind", "due_date", "amount_cents", "status", "note", "completed_at"]));
      res.json({ member, documents, deadlines });
    } catch (e) { console.error("[member] me:", e.message); res.status(500).json({ error: "Could not load your dashboard." }); }
  });

  // A photo, only ever to the member who owns it.
  router.get("/app/api/documents/:id/file", needLogin, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(404).end();
    try {
      const { data: d } = await supabase.from("documents").select("id,storage_path,media_type").eq("id", id).eq("member_phone", req.phone).maybeSingle();
      if (!d || !d.storage_path) return res.status(404).json({ error: "Not found." });
      const dl = await supabase.storage.from("documents").download(d.storage_path);
      if (dl.error || !dl.data) return res.status(404).json({ error: "Not found." });
      const buf = Buffer.from(await dl.data.arrayBuffer());
      const type = /^(image\/(jpeg|png|gif|webp)|application\/pdf)$/.test(d.media_type || "") ? d.media_type : "application/octet-stream";
      res.set({ "Content-Type": type, "Content-Disposition": "inline", "Content-Security-Policy": "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox", "Cache-Control": "private, no-store" });
      res.send(buf);
    } catch (e) { console.error("[member] file:", e.message); res.status(500).json({ error: "Could not open that file." }); }
  });

  router.patch("/app/api/deadlines/:id", needLogin, async (req, res) => {
    const id = Number(req.params.id), st = (req.body || {}).status;
    if (!Number.isInteger(id) || !["open", "done", "dismissed"].includes(st)) return res.status(400).json({ error: "Bad request." });
    try {
      const { data: d } = await supabase.from("deadlines").select("id,status").eq("id", id).eq("member_phone", req.phone).maybeSingle();
      if (!d) return res.status(404).json({ error: "Not found." });
      const patch = { status: st, completed_at: st === "done" ? new Date(now()).toISOString() : null };
      if (st === "open" && d.status === "done") patch.reminders_sent = {};
      await supabase.from("deadlines").update(patch).eq("id", id).eq("member_phone", req.phone);
      res.json({ ok: true });
    } catch (e) { console.error("[member] deadline:", e.message); res.status(500).json({ error: "Could not update that." }); }
  });

  router.post("/app/api/deadlines", needLogin, async (req, res) => {
    const b = req.body || {}, title = typeof b.title === "string" ? b.title.trim().slice(0, 120) : "";
    const due = typeof b.due_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(b.due_date) && !Number.isNaN(Date.parse(b.due_date)) ? b.due_date : null;
    if (!title || !due) return res.status(400).json({ error: "Add a title and a due date." });
    const cents = b.amount_dollars === "" || b.amount_dollars == null ? null : Math.round(Number(b.amount_dollars) * 100);
    if (cents != null && (!Number.isFinite(cents) || cents < 0 || cents > 1e10)) return res.status(400).json({ error: "Amount must be a positive number." });
    try {
      const { data: open } = await supabase.from("deadlines").select("id").eq("member_phone", req.phone).eq("status", "open");
      if ((open || []).length >= 200) return res.status(409).json({ error: "You've reached the limit of open deadlines." });
      const ins = await supabase.from("deadlines").insert({ member_phone: req.phone, title, kind: "manual", due_date: due, amount_cents: cents, status: "open" });
      if (ins.error) return res.status(/duplicate|unique/i.test(ins.error.message) ? 409 : 500).json({ error: /duplicate|unique/i.test(ins.error.message) ? "You already have that deadline." : "Could not add that." });
      res.json({ ok: true });
    } catch (e) { console.error("[member] add deadline:", e.message); res.status(500).json({ error: "Could not add that." }); }
  });

  return router;
}

function mountMemberApp(app, supabase, twilioSend) {
  const secret = process.env.MEMBER_SESSION_SECRET || (process.env.SUPABASE_SERVICE_ROLE_KEY ? crypto.createHmac("sha256", process.env.SUPABASE_SERVICE_ROLE_KEY).update("ff-member-session-v1").digest("hex") : null);
  if (!secret) { console.warn("[member] dashboard disabled: no session secret available"); return; }
  app.set("trust proxy", 1);
  app.use(createMemberApp({ supabase, sendSms: twilioSend, secret }));
}

module.exports = { createMemberApp, mountMemberApp, normalizePhone, makeSession, readSession };
