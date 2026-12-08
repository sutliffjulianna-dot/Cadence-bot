// Paying for FileFirm: who has paid access, signed pay links that can be texted, Stripe Checkout,
// the Stripe customer portal (manage / cancel), and the public /pricing page.
//
// Paywall: reminders and setup are free. Filing photos, links and uploads needs a paid (or founding) plan.
const crypto = require("crypto");
const express = require("express");

const BASE = () => String(process.env.PUBLIC_URL || "https://getfilefirm.com").replace(/\/+$/, "");
const SUPPORT = () => (/^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(process.env.SUPPORT_EMAIL || "") ? process.env.SUPPORT_EMAIL : "hello@getfilefirm.com");
const PRO_ENABLED = () => process.env.PRO_ENABLED === "1";
const LINK_TTL_MIN = 3 * 24 * 60; // pay links work for 3 days
const PLAN_CODE = { filefirm: "f", pro: "p" }, CODE_PLAN = { f: "filefirm", p: "pro" };
const DEFAULT_CENTS = { filefirm: 2900, pro: 5900 };
const NAMES = { free: "Free", filefirm: "FileFirm", pro: "FileFirm Pro" };

const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (c) => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });

function normalizePhone(raw) {
  const d = String(raw || "").replace(/\D/g, "");
  if (d.length === 10) return "+1" + d;
  if (d.length === 11 && d[0] === "1") return "+" + d;
  return null;
}

// Paid access = a live Stripe subscription, or a founding (comp) plan that has not run out.
// past_due still counts: Stripe is retrying the card, and cutting someone off mid-retry is a bad first impression.
function hasPaidAccess(m, now = Date.now()) {
  if (!m) return false;
  if (m.plan_source === "comp" && m.plan && m.plan !== "free") {
    if (!m.comp_until) return true;
    return String(m.comp_until).slice(0, 10) >= new Date(now).toISOString().slice(0, 10);
  }
  return ["active", "trialing", "past_due"].includes(m.subscription_status);
}

// ── signed pay links ─────────────────────────────────────────────────────
function deriveSecret(env = process.env) {
  if (env.BILLING_LINK_SECRET) return env.BILLING_LINK_SECRET;
  const base = env.MEMBER_SESSION_SECRET || env.SUPABASE_SERVICE_ROLE_KEY;
  return base ? crypto.createHmac("sha256", base).update("ff-pay-link-v1").digest("hex") : null;
}
const mac = (secret, payload) => crypto.createHmac("sha256", secret).update("pay|" + payload).digest("base64url").slice(0, 22);
function signPayToken(secret, phone, plan = "filefirm", nowMs = Date.now()) {
  const digits = String(phone).replace(/\D/g, "");
  const payload = Buffer.from(JSON.stringify({ p: digits, k: PLAN_CODE[plan] || "f", e: Math.floor(nowMs / 60000) + LINK_TTL_MIN })).toString("base64url");
  return payload + "." + mac(secret, payload);
}
function readPayToken(secret, token, nowMs = Date.now()) {
  if (typeof token !== "string" || token.length > 200) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const want = mac(secret, payload);
  if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
  try {
    const o = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (!o || typeof o.p !== "string" || o.e < Math.floor(nowMs / 60000)) return null;
    const phone = normalizePhone(o.p);
    return phone ? { phone, plan: CODE_PLAN[o.k] || "filefirm" } : null;
  } catch { return null; }
}
const payUrl = (secret, phone, plan) => `${BASE()}/pay/${signPayToken(secret, phone, plan)}`;

function createBilling({ supabase, stripe, secret, sendSms, now = () => Date.now() }) {
  const MEMBER_COLS = "phone,email,first_name,plan,plan_source,comp_until,subscription_status,stripe_customer_id,opted_out";
  const getMember = async (phone) => (await supabase.from("members").select(MEMBER_COLS).eq("phone", phone).maybeSingle()).data || null;

  async function accessFor(phone) { return hasPaidAccess(await getMember(phone), now()); }

  async function planPrices() {
    const out = { filefirm: { cents: DEFAULT_CENTS.filefirm, priceId: null }, pro: { cents: DEFAULT_CENTS.pro, priceId: null } };
    try {
      const { data } = await supabase.from("stripe_plans").select("price_id,plan_key,interval,amount_cents,active").in("plan_key", ["filefirm", "pro"]).eq("active", true);
      for (const p of data || []) if (p.interval === "month" && p.amount_cents > 0 && out[p.plan_key]) out[p.plan_key] = { cents: p.amount_cents, priceId: p.price_id };
    } catch (_) { /* fall back to the list price; checkout will say so if nothing is mapped */ }
    return out;
  }

  const fail = (status, message) => Object.assign(new Error(message), { status, safe: true }); // safe = written for the member to read

  async function checkoutUrl(phone, plan = "filefirm") {
    if (!stripe) throw fail(503, "Payments aren't switched on yet. Please email " + SUPPORT() + ".");
    if (!["filefirm", "pro"].includes(plan)) throw fail(400, "Pick a plan.");
    if (plan === "pro" && !PRO_ENABLED()) throw fail(400, "FileFirm Pro isn't open yet.");
    const m = await getMember(phone);
    if (!m) throw fail(404, "We couldn't find that account.");
    if (hasPaidAccess(m, now()) && m.plan_source !== "comp") throw fail(409, "You already have an active plan. Use Manage billing in your dashboard.");
    const price = (await planPrices())[plan].priceId;
    if (!price) throw fail(503, "That plan isn't ready to buy yet. Please email " + SUPPORT() + ".");
    const s = await stripe.checkout.sessions.create({
      mode: "subscription",
      line_items: [{ price, quantity: 1 }],
      client_reference_id: phone.replace(/\D/g, ""),   // Stripe only allows letters, digits, - and _ here
      metadata: { member_phone: phone },
      subscription_data: { metadata: { member_phone: phone } },
      ...(m.stripe_customer_id ? { customer: m.stripe_customer_id } : m.email ? { customer_email: m.email } : {}),
      allow_promotion_codes: true,
      success_url: `${BASE()}/pay/thanks`,
      cancel_url: `${BASE()}/pricing`,
    });
    if (!s || !s.url) throw fail(502, "Stripe didn't give us a payment page. Please try again.");
    return s.url;
  }

  async function portalUrl(phone) {
    if (!stripe) throw fail(503, "Billing isn't switched on yet.");
    const m = await getMember(phone);
    if (!m || !m.stripe_customer_id) throw fail(404, "There's no paid subscription on this account to manage.");
    const s = await stripe.billingPortal.sessions.create({ customer: m.stripe_customer_id, return_url: `${BASE()}/app/` });
    return s.url;
  }

  // The words the bot texts to someone who needs to pay.
  const payText = (phone, plan = "filefirm", prices) => {
    const cents = (prices && prices[plan] && prices[plan].cents) || DEFAULT_CENTS[plan];
    return `${NAMES[plan]} is ${money(cents)}/month. I read and file your photos and links, and keep your records in your dashboard. Your reminders stay free. Start here (link works for 3 days): ${payUrl(secret, phone, plan)}`;
  };

  return { hasPaidAccess, accessFor, checkoutUrl, portalUrl, planPrices, payText, getMember, payUrl: (phone, plan) => payUrl(secret, phone, plan) };
}

// ── public pages ─────────────────────────────────────────────────────────
function page(title, body) {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${esc(title)} | FileFirm</title>
<link rel="canonical" href="${BASE()}/pricing"/>
<link rel="icon" type="image/svg+xml" href="/favicon.svg"/>
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png"/>
<link rel="apple-touch-icon" href="/apple-touch-icon.png"/>
<meta name="theme-color" content="#071E3B"/>
<style>
*,*::before,*::after{box-sizing:border-box}
body{margin:0;font:16px/1.6 system-ui,-apple-system,"Segoe UI",Inter,sans-serif;color:#0E2644;background:#F4F6FA}
header{background:#071E3B;padding:16px 24px}header a{color:#fff;font-weight:700;font-size:20px;text-decoration:none}header span{color:#9CB7D9}
main{max-width:980px;margin:0 auto;padding:36px 20px 60px}
h1{font-size:34px;line-height:1.15;margin:0 0 8px;color:#071E3B}.lead{font-size:18px;color:#2B3C55;max-width:620px;margin:0 0 26px}
.plans{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:16px;align-items:stretch}
.plan{background:#fff;border:1px solid #E4E9F0;border-radius:16px;padding:24px;display:flex;flex-direction:column}
.plan.main{border:2px solid #1F6FE0}.tag{font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#1F6FE0}
.plan h2{margin:4px 0 0;font-size:22px;color:#071E3B}.price{font-size:34px;font-weight:800;color:#071E3B;margin:6px 0 2px}.price small{font-size:15px;font-weight:500;color:#6B7A90}
.plan ul{padding-left:20px;margin:14px 0 18px;color:#2B3C55;flex:1}.plan li{margin:5px 0}
.btn{display:inline-block;border:0;border-radius:10px;padding:13px 18px;font:700 16px system-ui,sans-serif;background:#1F6FE0;color:#fff;text-align:center;text-decoration:none;cursor:pointer;width:100%}
.btn.ghost{background:#EBF3FF;color:#1F6FE0}.btn[disabled]{opacity:.6;cursor:default}
.soon{border-radius:10px;padding:13px 18px;background:#F4F6FA;color:#6B7A90;font-weight:700;text-align:center}
form.txt{display:flex;flex-direction:column;gap:8px}form.txt input{padding:12px;border:1px solid #C9D3E0;border-radius:10px;font:16px system-ui,sans-serif;width:100%}
.msg{font-size:14px;margin-top:8px;min-height:1.2em;color:#2B3C55}.msg.bad{color:#B3261E}
.fine{margin-top:30px;color:#516178;font-size:14px;max-width:760px}.fine a{color:#1F6FE0}
.box{background:#fff;border:1px solid #E4E9F0;border-radius:16px;padding:32px;max-width:560px;margin:30px auto}
footer{max-width:980px;margin:0 auto 40px;padding:0 20px;color:#6B7A90;font-size:14px}footer a{color:#1F6FE0}
</style></head><body>
<header><a href="/">File<span>Firm</span></a></header>
<main>${body}</main>
<footer><a href="/privacy">Privacy Policy</a> · <a href="/terms">Terms &amp; Conditions</a> · FileFirm is a product of JS Elizabeth &amp; Companies. Not legal or tax advice.</footer>
</body></html>`;
}

function pricingHtml(prices) {
  const f = prices.filefirm.cents, p = prices.pro.cents, pro = PRO_ENABLED();
  return page("Pricing", `
<h1>Simple pricing</h1>
<p class="lead">Start free. Pay when you want FileFirm to read and file your paperwork for you.</p>
<div class="plans">
  <div class="plan"><div class="tag">Start here</div><h2>Free</h2><div class="price">$0</div>
    <ul><li>Quick setup by text</li><li>Your business snapshot, tax set-aside estimate and state filing help</li><li>Deadlines you add are texted at 30, 7 and 1 day</li><li>Your own dashboard login</li></ul>
    <a class="btn ghost" href="/">Get started free</a></div>
  <div class="plan main"><div class="tag">Most people</div><h2>FileFirm</h2><div class="price">${money(f)}<small>/month</small></div>
    <ul><li>Everything in Free</li><li>Text a photo of a receipt, bill or mail and it is read and filed</li><li>Text a link and it is opened, read and filed</li><li>Records by year and folder, ready for tax time</li><li>Save a month or a year to your phone or computer, or print a statement for your tax preparer</li><li>Due dates found on your paperwork become reminders</li><li>Tax payment tracker with proof you attach</li></ul>
    <div id="buy">
      <form class="txt" id="textlink" novalidate><input name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="Your mobile number" aria-label="Your mobile number" required/><button class="btn" type="submit">Text me a payment link</button></form>
      <div class="msg" id="msg" role="status" aria-live="polite"></div>
    </div></div>
  <div class="plan"><div class="tag">${pro ? "More help" : "Coming soon"}</div><h2>FileFirm Pro</h2><div class="price">${money(p)}<small>/month</small></div>
    <ul><li>Everything in FileFirm</li><li>${pro ? "Extra support for growing businesses" : "We are finishing this plan. It is not open for purchase yet."}</li></ul>
    ${pro ? `<button class="btn ghost" id="buypro" type="button">Choose Pro</button>` : `<div class="soon">Not open yet</div>`}</div>
</div>
<p class="fine"><strong>What FileFirm does not do:</strong> it does not file with your state or the IRS, pay your taxes, or give legal or tax advice. It reminds you, explains what is due, and keeps your records.</p>
<p class="fine">Billed monthly through Stripe. Cancel any time from your dashboard, and your plan stays active until the end of the month you paid for. Not happy? Ask within 30 days of your first payment at <a href="mailto:${esc(SUPPORT())}">${esc(SUPPORT())}</a> and we refund it. We never store your card. Founding members have FileFirm free, so there is nothing to pay. Questions? Email us or text Cadence at 770-343-3911.</p>
<script src="/pricing.js"></script>`);
}

const stateBox = (h, p) => page(h, `<div class="box"><h1 style="font-size:26px">${esc(h)}</h1><p>${p}</p><p><a class="btn" href="/app/">Open my dashboard</a></p></div>`);

function mountBilling(app, billing, { secret, sendSms }) {
  const r = express.Router();
  const hits = new Map();
  const throttle = (key, max) => { const t = Date.now(), a = (hits.get(key) || []).filter((x) => t - x < 15 * 60 * 1000); a.push(t); hits.set(key, a); return a.length <= max; };
  const noStore = (res) => res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow" });

  r.get("/pricing", async (req, res) => {
    res.set("Cache-Control", "public, max-age=120");
    res.type("html").send(pricingHtml(await billing.planPrices()));
  });

  r.get("/pay/thanks", (req, res) => {
    noStore(res);
    res.type("html").send(page("You're in", `<div class="box"><h1 style="font-size:26px">Thank you. You're in. 🎉</h1><p>Your payment went through. It can take a minute to switch on. Then text Cadence a photo of a receipt, bill or piece of mail, or text a link, and it is filed for you.</p><p><a class="btn" href="/app/">Open my dashboard</a></p></div>`));
  });

  r.get("/pay/:token", async (req, res) => {
    noStore(res);
    const t = readPayToken(secret, req.params.token);
    if (!t) return res.status(410).type("html").send(page("Link expired", `<div class="box"><h1 style="font-size:26px">This link has expired</h1><p>Payment links last 3 days. Text <strong>UPGRADE</strong> to Cadence at 770-343-3911 for a fresh one, or <a href="/pricing">get one on the pricing page</a>.</p></div>`));
    try {
      const m = await billing.getMember(t.phone);
      if (m && billing.hasPaidAccess(m) && m.plan_source !== "comp") return res.type("html").send(stateBox("You already have a plan", "Your FileFirm plan is active. You can manage or cancel it from your dashboard."));
      res.redirect(303, await billing.checkoutUrl(t.phone, t.plan));
    } catch (e) {
      console.error("[billing] pay link:", e.message);
      res.status(e.safe ? e.status : 500).type("html").send(page("Couldn't open checkout", `<div class="box"><h1 style="font-size:26px">We couldn't open checkout</h1><p>${esc(e.safe ? e.message : "Something went wrong on our side. Please try again in a minute.")}</p></div>`));
    }
  });

  // "Text me a payment link": only ever texts a number that already has an account. Same answer either way.
  r.post("/billing/text-link", express.json({ limit: "2kb" }), async (req, res) => {
    const o = req.headers.origin;
    if (o) { try { if (new URL(o).host !== req.headers.host) return res.status(403).json({ error: "Not allowed." }); } catch { return res.status(403).json({ error: "Not allowed." }); } }
    if (!/application\/json/.test(req.headers["content-type"] || "")) return res.status(415).json({ error: "Send JSON." });
    const phone = normalizePhone((req.body || {}).phone);
    if (!phone) return res.status(400).json({ error: "Enter the 10-digit mobile number you signed up with." });
    const plan = (req.body || {}).plan === "pro" && PRO_ENABLED() ? "pro" : "filefirm";
    if (!throttle("ip|" + req.ip, 8) || !throttle("ph|" + phone, 3)) return res.status(429).json({ error: "Too many tries. Please wait a few minutes." });
    const generic = { ok: true, message: "If that number has a FileFirm account, a payment link is on its way by text. No account yet? Start free first, then come back." };
    try {
      const m = await billing.getMember(phone);
      if (m && !m.opted_out && !(billing.hasPaidAccess(m))) await sendSms(phone, billing.payText(phone, plan, await billing.planPrices()));
    } catch (e) { console.error("[billing] text-link:", e.message); }
    res.json(generic);
  });

  app.use(r);
}

module.exports = { createBilling, mountBilling, hasPaidAccess, signPayToken, readPayToken, deriveSecret, normalizePhone, pricingHtml, NAMES };
