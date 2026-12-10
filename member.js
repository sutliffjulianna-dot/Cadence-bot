// Member dashboard: text-a-code login and each member's own data. A member can only ever read
// rows whose member_phone is the phone in their signed session cookie.
const crypto = require("crypto");
const express = require("express");
const docsLib = require("./docs");
const exportsLib = require("./exports");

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

const FOLDERS = ["tax", "receipts", "mail", "insurance", "legal", "bank", "formation", "other"];
const UPLOAD_TYPES = { "image/jpeg": [[0xff, 0xd8, 0xff]], "image/png": [[0x89, 0x50, 0x4e, 0x47]], "image/gif": [[0x47, 0x49, 0x46, 0x38]], "image/webp": [[0x52, 0x49, 0x46, 0x46]], "application/pdf": [[0x25, 0x50, 0x44, 0x46, 0x2d]] };
const MAX_UPLOAD = 10 * 1024 * 1024, MAX_DOCS = 1000;
const hasMagic = (buf, type) => (UPLOAD_TYPES[type] || []).some((sig) => sig.every((b, i) => buf[i] === b)) && (type !== "image/webp" || buf.slice(8, 12).toString() === "WEBP");
const isoDate = (x) => (typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x) && !Number.isNaN(Date.parse(x)) ? x : null);

function createMemberApp({ supabase, sendSms, secret, now = () => Date.now(), secureCookie = true, ai = docsLib.aiEnabled, readImage = (buffer, mime) => docsLib.readDocument({ buffer, mime }), billing = null, support = null, exporter = null, guideFor = null }) {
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
  router.use("/app/api", (req, res, next) => (req.method === "POST" && req.path === "/documents" ? next() : express.json({ limit: "20kb" })(req, res, next)));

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

  const billingErr = (res, e) => res.status(e.safe ? e.status : 500).json({ error: e.safe ? e.message : "Could not open billing. Please try again, or email hello@getfilefirm.com." });
  router.post("/app/api/billing/checkout", needLogin, async (req, res) => {
    if (!billing) return res.status(503).json({ error: "Billing isn't switched on yet." });
    try { res.json({ url: await billing.checkoutUrl(req.phone, (req.body || {}).plan === "pro" ? "pro" : "filefirm") }); } catch (e) { console.error("[member] checkout:", e.message); billingErr(res, e); }
  });
  router.post("/app/api/billing/portal", needLogin, async (req, res) => {
    if (!billing) return res.status(503).json({ error: "Billing isn't switched on yet." });
    try { res.json({ url: await billing.portalUrl(req.phone) }); } catch (e) { console.error("[member] portal:", e.message); billingErr(res, e); }
  });
  router.post("/app/api/support", needLogin, async (req, res) => {
    if (!support) return res.status(503).json({ error: "Support isn't switched on yet. Please email hello@getfilefirm.com." });
    try { await support.submit({ phone: req.phone, body: (req.body || {}).body, channel: "dashboard" }); res.json({ ok: true, thread: await support.thread(req.phone) }); }
    catch (e) { console.error("[member] support:", e.message); res.status(e.safe ? e.status : 500).json({ error: e.safe ? e.message : "Could not send that. Please try again, or email hello@getfilefirm.com." }); }
  });
  router.post("/app/api/logout", (req, res) => { setCookie(res, "", 0); res.json({ ok: true }); });

  router.get("/app/api/me", needLogin, async (req, res) => {
    try {
      const phone = req.phone;
      const { data: m } = await supabase.from("members").select("phone,first_name,business_name,state,entity_type,plan,plan_source,comp_until,subscription_status,opted_out,stripe_customer_id").eq("phone", phone).maybeSingle();
      if (!m) { setCookie(res, "", 0); return res.status(401).json({ error: "Please log in." }); }
      const docsQ = await supabase.from("documents").select("id,doc_type,category,vendor,doc_date,amount_cents,due_date,summary,status,needs_review,media_type,source,media_url,tax_year,folder,title,created_at").eq("member_phone", phone);
      const dlQ = await supabase.from("deadlines").select("id,title,kind,due_date,amount_cents,status,note,completed_at").eq("member_phone", phone);
      const docs = (docsQ.data || []).sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, 500);
      const dls = (dlQ.data || []).filter((d) => d.status !== "dismissed").sort((a, b) => (a.due_date > b.due_date ? 1 : -1));
      const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k] === undefined ? null : o[k]]));
      const member = pick(m, ["phone", "first_name", "business_name", "state", "entity_type", "plan", "plan_source", "comp_until", "subscription_status"]);
      const documents = docs.map((x) => ({ ...pick(x, ["id", "doc_type", "category", "vendor", "doc_date", "amount_cents", "due_date", "summary", "status", "needs_review", "media_type", "source", "tax_year", "folder", "title", "created_at"]), link: x.source === "link" && /^https:\/\//.test(x.media_url || "") ? x.media_url : null }));
      const deadlines = dls.map((x) => pick(x, ["id", "title", "kind", "due_date", "amount_cents", "status", "note", "completed_at"]));
      const tpQ = await supabase.from("tax_payments").select("id,title,jurisdiction,tax_year,due_date,amount_cents,status,paid_on,verified_on,proof_document_id,note").eq("member_phone", phone);
      const tax_payments = (tpQ.data || []).sort((a, b) => ((a.due_date || "9999") > (b.due_date || "9999") ? 1 : -1)).map((x) => pick(x, ["id", "title", "jurisdiction", "tax_year", "due_date", "amount_cents", "status", "paid_on", "verified_on", "proof_document_id", "note"]));
      const paid = billing ? billing.hasPaidAccess(m, now()) : true;
      const thread = support ? await support.thread(phone) : null;
      let guide = null;
      try { const g = guideFor && m.state ? guideFor(m.state) : null; if (g) guide = { name: g.name, deadline: g.deadline || null, fee: g.fee || null, portal: g.portal || null, portalUrl: /^https:\/\//.test(g.portalUrl || "") ? g.portalUrl : null, slug: String(g.name || "").toLowerCase().replace(/\s+/g, "-") }; } catch (e) { guide = null; }
      res.json({ member, documents, deadlines, tax_payments, access: { paid, can_manage: !!m.stripe_customer_id }, support: thread, guide });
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


  // ── Save my records: ZIP download, texted one-time link, printable statement ──
  const scopeOf = (src) => exportsLib.parseScope(src);
  router.get("/app/api/export.zip", needLogin, async (req, res) => {
    if (!exporter) return res.status(503).json({ error: "Saving records isn't switched on yet." });
    const scope = scopeOf(req.query);
    if (!scope) return res.status(400).json({ error: "Pick a year or month." });
    try { const r = await exporter.download(req.phone, scope, res); if (r.status !== 200) res.status(r.status).json({ error: r.error }); }
    catch (e) { console.error("[member] export:", e.message); if (!res.headersSent) res.status(500).json({ error: "Could not save your records. Please try again." }); }
  });
  router.post("/app/api/export/text-link", needLogin, async (req, res) => {
    if (!exporter) return res.status(503).json({ error: "Saving records isn't switched on yet." });
    const scope = scopeOf(req.body || {});
    if (!scope) return res.status(400).json({ error: "Pick a year or month." });
    try { const r = await exporter.textLink(req.phone, scope); res.status(r.status).json(r.error ? { error: r.error } : { ok: true }); }
    catch (e) { console.error("[member] export link:", e.message); res.status(500).json({ error: "Could not make a link. Please try again." }); }
  });
  router.get("/app/statement", async (req, res) => {
    const phone = who(req);
    res.set({ "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" });
    if (!phone) return res.redirect(303, "/app/");
    const scope = scopeOf(req.query);
    if (!exporter || !scope) return res.status(400).type("text/plain").send("Pick a year or month from your dashboard.");
    try {
      const [m, docs] = [await exporter.member(phone), await exporter.select(phone, scope)];
      res.set("Content-Security-Policy", "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
      res.type("html").send(exportsLib.statementHtml({ member: m || {}, docs, scope, imgSrc: (d) => "/app/api/documents/" + d.id + "/file", generated: new Date(now()).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "long", day: "numeric", year: "numeric" }) }));
    } catch (e) { console.error("[member] statement:", e.message); res.status(500).type("text/plain").send("Could not load your statement."); }
  });
  const linkHeaders = (res) => res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; frame-ancestors 'none'" });
  router.get("/export/:token", async (req, res) => {
    linkHeaders(res);
    if (!exporter || !throttle(req.ip, 40)) return res.status(410).type("html").send(exportsLib.goneHtml);
    try {
      const row = await exporter.peek(req.params.token);
      const scope = row && exportsLib.parseScope(row.scope);
      if (!row || !scope) return res.status(410).type("html").send(exportsLib.goneHtml);
      res.type("html").send(exportsLib.linkPageHtml({ scope, count: row.file_count, token: req.params.token }));
    } catch (e) { res.status(410).type("html").send(exportsLib.goneHtml); }
  });
  router.post("/export/:token/download", async (req, res) => {
    linkHeaders(res);
    if (!exporter || !throttle(req.ip, 40)) return res.status(410).type("html").send(exportsLib.goneHtml);
    const r = await exporter.redeem(req.params.token, res);
    if (r.status !== 200 && !res.headersSent) res.status(r.status === 404 ? 404 : 410).type("html").send(exportsLib.goneHtml);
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

  /* ───── records: upload, edit, delete ───── */
  const uploads = new Map();
  const taxYear = (v) => { if (v === "" || v == null) return null; const n = Number(v); return Number.isInteger(n) && n >= 1990 && n <= new Date(now()).getFullYear() + 1 ? n : undefined; };
  const folderOf = (v) => (v == null || v === "" ? "other" : FOLDERS.includes(v) ? v : undefined);

  router.post("/app/api/documents", needLogin, async (req, res, next) => { // filing is a paid feature; reading and deadlines stay free
    try { if (billing && !(await billing.accessFor(req.phone))) return res.status(402).json({ error: "Filing documents is part of FileFirm. Upgrade to upload.", upgrade: true }); next(); }
    catch (e) { console.error("[member] access check:", e.message); res.status(500).json({ error: "Could not check your plan. Try again." }); }
  }, express.json({ limit: "15mb" }), async (req, res) => {
    const b = req.body || {}, type = String(b.type || "").toLowerCase();
    if (!UPLOAD_TYPES[type]) return res.status(400).json({ error: "Upload a photo (JPG, PNG, GIF, WebP) or a PDF." });
    if (typeof b.data !== "string" || !/^[A-Za-z0-9+/=\s]+$/.test(b.data)) return res.status(400).json({ error: "That file couldn't be read. Try again." });
    const buffer = Buffer.from(b.data, "base64");
    if (!buffer.length) return res.status(400).json({ error: "That file is empty." });
    if (buffer.length > MAX_UPLOAD) return res.status(413).json({ error: "That file is over 10 MB. Try a smaller one." });
    if (!hasMagic(buffer, type)) return res.status(400).json({ error: "That file doesn't look like the type it says it is." });
    const year = taxYear(b.tax_year), folder = folderOf(b.folder);
    if (year === undefined) return res.status(400).json({ error: "Pick a valid tax year." });
    if (folder === undefined) return res.status(400).json({ error: "Pick a folder from the list." });
    const t = now(), mine = (uploads.get(req.phone) || []).filter((x) => t - x < 3600000);
    if (mine.length >= 40) return res.status(429).json({ error: "That's a lot of uploads in an hour. Please wait a bit." });
    try {
      const { data: have } = await supabase.from("documents").select("id").eq("member_phone", req.phone);
      if ((have || []).length >= MAX_DOCS) return res.status(409).json({ error: "You've reached the limit of stored records." });
      mine.push(t); uploads.set(req.phone, mine);
      const name = typeof b.filename === "string" ? b.filename.replace(/[\u0000-\u001f]/g, "").replace(/\.[A-Za-z0-9]{1,5}$/, "").trim().slice(0, 120) : "";
      const title = (typeof b.title === "string" && b.title.trim() ? b.title.trim() : name || "Untitled").slice(0, 120);
      const doc = await docsLib.storeDocument({ supabase, phone: req.phone, buffer, mime: type, source: "upload", extra: { title, tax_year: year, folder } });
      const isImage = type !== "application/pdf";
      await supabase.from("documents").update(isImage && ai() ? { category: folder === "receipts" ? "receipt" : "mail" } : { status: "filed", category: folder === "receipts" ? "receipt" : "mail" }).eq("id", doc.id);
      if (isImage && ai()) setImmediate(async () => {
        try { const r = await readImage(buffer, type); const msg = await docsLib.recordRead({ supabase, phone: req.phone, doc, r }); if (msg === null) await supabase.from("documents").update({ status: "filed", needs_review: true }).eq("id", doc.id); }
        catch (e) { console.error("[member] could not read upload:", e.message); await supabase.from("documents").update({ status: "filed", read_error: String(e.message).slice(0, 200), needs_review: true }).eq("id", doc.id); }
      });
      res.json({ ok: true, id: doc.id });
    } catch (e) { console.error("[member] upload:", e.message); res.status(500).json({ error: "Could not save that file. Please try again." }); }
  });

  router.patch("/app/api/documents/:id", needLogin, async (req, res) => {
    const id = Number(req.params.id), b = req.body || {}, patch = {};
    if (!Number.isInteger(id)) return res.status(404).json({ error: "Not found." });
    if ("tax_year" in b) { const y = taxYear(b.tax_year); if (y === undefined) return res.status(400).json({ error: "Pick a valid tax year." }); patch.tax_year = y; }
    if ("folder" in b) { const f = folderOf(b.folder); if (f === undefined) return res.status(400).json({ error: "Pick a folder from the list." }); patch.folder = f; }
    if ("title" in b) { const t = typeof b.title === "string" ? b.title.trim().slice(0, 120) : ""; if (!t) return res.status(400).json({ error: "Give it a title." }); patch.title = t; }
    if (!Object.keys(patch).length) return res.status(400).json({ error: "Nothing to change." });
    try {
      const { data: d } = await supabase.from("documents").select("id").eq("id", id).eq("member_phone", req.phone).maybeSingle();
      if (!d) return res.status(404).json({ error: "Not found." });
      await supabase.from("documents").update(patch).eq("id", id).eq("member_phone", req.phone);
      res.json({ ok: true });
    } catch (e) { console.error("[member] doc edit:", e.message); res.status(500).json({ error: "Could not update that." }); }
  });

  router.delete("/app/api/documents/:id", needLogin, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(404).json({ error: "Not found." });
    try {
      const { data: d } = await supabase.from("documents").select("id,storage_path").eq("id", id).eq("member_phone", req.phone).maybeSingle();
      if (!d) return res.status(404).json({ error: "Not found." });
      if (d.storage_path) { const rm = await supabase.storage.from("documents").remove([d.storage_path]); if (rm && rm.error) return res.status(500).json({ error: "Could not delete that file. Please try again." }); }
      await supabase.from("tax_payments").update({ proof_document_id: null }).eq("member_phone", req.phone).eq("proof_document_id", id);
      await supabase.from("documents").delete().eq("id", id).eq("member_phone", req.phone);
      res.json({ ok: true });
    } catch (e) { console.error("[member] doc delete:", e.message); res.status(500).json({ error: "Could not delete that." }); }
  });

  /* ───── tax payments ───── */
  const JURIS = ["federal", "state", "local", "other"];
  router.post("/app/api/tax-payments", needLogin, async (req, res) => {
    const b = req.body || {}, title = typeof b.title === "string" ? b.title.trim().slice(0, 120) : "";
    const jurisdiction = b.jurisdiction || "federal", year = taxYear(b.tax_year), due = b.due_date ? isoDate(b.due_date) : null;
    const cents = b.amount_dollars === "" || b.amount_dollars == null ? null : Math.round(Number(b.amount_dollars) * 100);
    if (!title) return res.status(400).json({ error: "Give the payment a name, like 2026 Q4 estimated tax." });
    if (!JURIS.includes(jurisdiction)) return res.status(400).json({ error: "Pick federal, state, local or other." });
    if (year === undefined) return res.status(400).json({ error: "Pick a valid tax year." });
    if (b.due_date && !due) return res.status(400).json({ error: "That due date isn't valid." });
    if (cents != null && (!Number.isFinite(cents) || cents < 0 || cents > 1e11)) return res.status(400).json({ error: "Amount must be a positive number." });
    try {
      const { data: have } = await supabase.from("tax_payments").select("id").eq("member_phone", req.phone);
      if ((have || []).length >= 500) return res.status(409).json({ error: "You've reached the limit of tax payments." });
      const ins = await supabase.from("tax_payments").insert({ member_phone: req.phone, title, jurisdiction, tax_year: year, due_date: due, amount_cents: cents, status: "due" });
      if (ins.error) throw new Error(ins.error.message);
      if (due && due >= new Date(now()).toISOString().slice(0, 10)) await supabase.from("deadlines").insert({ member_phone: req.phone, title, kind: "tax", due_date: due, amount_cents: cents, status: "open" }); // duplicates are fine to ignore
      res.json({ ok: true });
    } catch (e) { console.error("[member] add tax payment:", e.message); res.status(500).json({ error: "Could not add that." }); }
  });

  router.patch("/app/api/tax-payments/:id", needLogin, async (req, res) => {
    const id = Number(req.params.id), b = req.body || {};
    if (!Number.isInteger(id)) return res.status(404).json({ error: "Not found." });
    try {
      const { data: p } = await supabase.from("tax_payments").select("*").eq("id", id).eq("member_phone", req.phone).maybeSingle();
      if (!p) return res.status(404).json({ error: "Not found." });
      const patch = {}, today = new Date(now()).toISOString().slice(0, 10);
      if ("proof_document_id" in b) {
        if (b.proof_document_id === null) patch.proof_document_id = null;
        else {
          const did = Number(b.proof_document_id);
          const { data: d } = Number.isInteger(did) ? await supabase.from("documents").select("id").eq("id", did).eq("member_phone", req.phone).maybeSingle() : { data: null };
          if (!d) return res.status(400).json({ error: "Pick one of your own records as proof." });
          patch.proof_document_id = did;
        }
      }
      if ("status" in b) {
        if (!["due", "paid", "verified"].includes(b.status)) return res.status(400).json({ error: "Bad status." });
        if (b.status === "verified" && p.status === "due") return res.status(409).json({ error: "Mark it paid first." });
        patch.status = b.status;
        if (b.status === "due") { patch.paid_on = null; patch.verified_on = null; }
        if (b.status === "paid") { patch.paid_on = isoDate(b.paid_on) || p.paid_on || today; patch.verified_on = null; }
        if (b.status === "verified") { patch.verified_on = today; patch.paid_on = p.paid_on || today; }
      }
      if (!Object.keys(patch).length) return res.status(400).json({ error: "Nothing to change." });
      await supabase.from("tax_payments").update(patch).eq("id", id).eq("member_phone", req.phone);
      if (patch.status && p.due_date) await supabase.from("deadlines").update(patch.status === "due" ? { status: "open", completed_at: null } : { status: "done", completed_at: new Date(now()).toISOString() }).eq("member_phone", req.phone).eq("kind", "tax").eq("title", p.title).eq("due_date", p.due_date);
      res.json({ ok: true });
    } catch (e) { console.error("[member] tax payment:", e.message); res.status(500).json({ error: "Could not update that." }); }
  });

  router.delete("/app/api/tax-payments/:id", needLogin, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(404).json({ error: "Not found." });
    try {
      const { data: p } = await supabase.from("tax_payments").select("id").eq("id", id).eq("member_phone", req.phone).maybeSingle();
      if (!p) return res.status(404).json({ error: "Not found." });
      await supabase.from("tax_payments").delete().eq("id", id).eq("member_phone", req.phone);
      res.json({ ok: true });
    } catch (e) { console.error("[member] tax payment delete:", e.message); res.status(500).json({ error: "Could not delete that." }); }
  });

  router.use("/app/api", (err, req, res, next) => { // bad or oversized request bodies get a plain message, not an HTML error page
    if (res.headersSent) return next(err);
    res.status(err.status === 413 ? 413 : 400).json({ error: err.status === 413 ? "That file is too big." : "That request couldn't be read." });
  });

  return router;
}

function mountMemberApp(app, supabase, twilioSend, billing = null, support = null, guideFor = null) {
  const secret = process.env.MEMBER_SESSION_SECRET || (process.env.SUPABASE_SERVICE_ROLE_KEY ? crypto.createHmac("sha256", process.env.SUPABASE_SERVICE_ROLE_KEY).update("ff-member-session-v1").digest("hex") : null);
  if (!secret) { console.warn("[member] dashboard disabled: no session secret available"); return; }
  app.set("trust proxy", 1);
  app.use(createMemberApp({ supabase, sendSms: twilioSend, secret, billing, support, guideFor, exporter: exportsLib.createExporter({ supabase, sendSms: twilioSend }) }));
}

module.exports = { createMemberApp, mountMemberApp, normalizePhone, makeSession, readSession };
