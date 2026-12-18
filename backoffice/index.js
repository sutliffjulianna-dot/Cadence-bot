// FileFirm Back Office — private, admin-only.
//
// Access is enforced twice:
//   1. Server: every /api/admin request must carry a valid Supabase access token.
//   2. Database: each request's queries run as the `authenticated` role with that user's id, so
//      row-level security (public.is_admin()) decides what is visible even if this code had a bug.
//
// Nothing here is active until SUPABASE_DB_URL (and the Supabase URL/anon key) are set.

const express = require("express");
const path = require("path");
const { normalizeAll, normalizePhone, toISODate } = require("./importer");
const { handleVerifiedEvent, syncPlans } = require("./stripe");

const STATUSES = ["unknown", "not_started", "in_progress", "registered", "needs_follow_up"];
const FOLLOWUP_STATUSES = ["open", "waiting", "done", "dismissed"];
const REWARD_STATUSES = ["pending", "qualified", "granted", "declined"];
const MEMBER_FIELDS = {
  first_name: "text", email: "text", business_name: "text", state: "text", entity_type: "text",
  business_start_date: "date", registration_status: "status", next_due_date: "date", admin_notes: "text",
};
const MEMBER_COLS = `
  m.phone, m.first_name, m.email, m.created_at, (now()::date - m.created_at::date) as membership_days,
  m.business_name, m.state, m.entity_type,
  to_char(m.business_start_date,'YYYY-MM-DD') as business_start_date,
  m.registration_status, to_char(m.next_due_date,'YYYY-MM-DD') as next_due_date, m.last_verified_at,
  m.plan, m.subscription_status, m.price_id, m.current_period_end, m.cancel_at_period_end,
  m.stripe_customer_id, m.referral_code, m.admin_notes, m.signup_source,
  m.last_active, m.onboarding_step, m.plan_source, to_char(m.comp_until,'YYYY-MM-DD') as comp_until, m.comp_note`;

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const bad = (m) => new HttpError(400, m);

function createBackOffice(opts) {
  const { pool, verifyToken, login, refresh, stripe, stripeWebhookSecret, sendSms } = opts;
  const FOUNDING_LIMIT = Number.isInteger(opts.foundingLimit) && opts.foundingLimit > 0 ? opts.foundingLimit : 20;
  const router = express.Router();
  const configured = !!(pool && verifyToken);

  router.use((req, res, next) => {
    res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "X-Content-Type-Options": "nosniff" });
    next();
  });

  /* ───────── database access as the signed-in user ───────── */
  async function withUser(user, fn) {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("set local role authenticated");
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: user.id, role: "authenticated", email: user.email })]);
      if (!(await c.query("select public.is_admin() as a")).rows[0].a) throw new HttpError(403, "This account is not a Back Office admin.");
      const out = await fn(c);
      await c.query("commit");
      return out;
    } catch (e) { try { await c.query("rollback"); } catch (_) {} throw e; }
    finally { c.release(); }
  }
  // Webhook / system work: no user, runs as the connection's own role.
  async function withSystem(fn) {
    const c = await pool.connect();
    try { await c.query("begin"); const out = await fn(c); await c.query("commit"); return out; }
    catch (e) { try { await c.query("rollback"); } catch (_) {} throw e; }
    finally { c.release(); }
  }
  const audit = (c, user, action, target, detail) =>
    c.query("insert into admin_audit (admin_user, action, target, detail) values ($1,$2,$3,$4)", [user.id, action, target, detail ? JSON.stringify(detail) : null]);

  /* ───────── request plumbing ───────── */
  const wrap = (fn) => async (req, res) => {
    try {
      if (!configured) return res.status(503).json({ error: "Back Office is not configured yet. Set SUPABASE_DB_URL, SUPABASE_URL and SUPABASE_ANON_KEY." });
      await fn(req, res);
    } catch (e) {
      const m = /^(\d{5})$/.test(e.code || "") ? e : null;
      if (e instanceof HttpError) return res.status(e.status).json({ error: e.message });
      if (m && e.code === "23505") return res.status(409).json({ error: "That record already exists." });
      if (m && (e.code === "23514" || e.code === "23503" || e.code === "22P02" || e.code === "22007")) return res.status(400).json({ error: "Invalid value: " + (e.detail || e.message) });
      if (m && e.code === "42501") return res.status(403).json({ error: "Not allowed." });
      console.error("[backoffice]", req.method, req.path, e.message);
      res.status(500).json({ error: "Server error" });
    }
  };
  // Authenticated + admin: handler receives (req, res, c, user) inside one DB transaction.
  const admin = (fn) => wrap(async (req, res) => {
    const m = /^Bearer (.+)$/.exec(req.headers.authorization || "");
    if (!m) throw new HttpError(401, "Sign in required.");
    const user = await verifyToken(m[1]);
    if (!user) throw new HttpError(401, "Your session expired. Sign in again.");
    const out = await withUser(user, (c) => fn(req, res, c, user));
    if (!res.headersSent) res.json(out === undefined ? { ok: true } : out);
  });

  const asDate = (v, name) => {
    if (v === null || v === undefined || v === "") return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v).trim())) throw bad(name + " must be a date like 2026-12-31");
    const d = toISODate(v); if (!d) throw bad(name + " is not a real date"); return d;
  };
  const phoneOr400 = (v, name) => { const p = normalizePhone(v); if (!p) throw bad(name + " must be a 10-digit US phone number"); return p; };
  const textOrNull = (v) => (v === null || v === undefined || String(v).trim() === "" ? null : String(v).trim());

  /* ───────── auth (proxied so the browser only ever talks to this server) ───────── */
  const attempts = new Map();
  function throttle(req) {
    const k = req.ip, now = Date.now(); const a = (attempts.get(k) || []).filter((t) => now - t < 60000);
    if (a.length >= 8) throw new HttpError(429, "Too many attempts. Wait a minute and try again.");
    a.push(now); attempts.set(k, a);
  }
  async function sessionFor(tokens) {
    const user = await verifyToken(tokens.access_token);
    if (!user) throw new HttpError(401, "Sign-in failed.");
    await withUser(user, async () => {});                               // 403 if not an admin; tokens are never returned
    return { access_token: tokens.access_token, refresh_token: tokens.refresh_token, expires_in: tokens.expires_in, email: user.email };
  }
  router.post("/api/admin/login", express.json(), wrap(async (req, res) => {
    throttle(req);
    const { email, password } = req.body || {};
    if (!email || !password) throw bad("Email and password are required.");
    const tokens = await login(String(email), String(password));
    if (!tokens) throw new HttpError(401, "Email or password is incorrect.");
    res.json(await sessionFor(tokens));
  }));
  // Finishing a password-reset email: the emailed link carries a short-lived token. Only a Back Office admin may use it.
  router.post("/api/admin/set-password", express.json(), wrap(async (req, res) => {
    throttle(req);
    if (!opts.setPassword) throw new HttpError(503, "Password reset is not configured.");
    const { access_token, password } = req.body || {};
    if (!access_token) throw bad("This reset link is missing its token. Request a new one.");
    if (typeof password !== "string" || password.length < 10) throw bad("Use at least 10 characters.");
    const user = await verifyToken(String(access_token));
    if (!user) throw new HttpError(401, "This reset link has expired. Request a new one.");
    await withUser(user, async () => {});
    if (!(await opts.setPassword(String(access_token), password))) throw new HttpError(400, "That password was not accepted. Try a longer one.");
    res.json({ ok: true });
  }));
  router.post("/api/admin/refresh", express.json(), wrap(async (req, res) => {
    throttle(req);
    const tokens = await refresh(String((req.body || {}).refresh_token || ""));
    if (!tokens) throw new HttpError(401, "Session expired. Sign in again.");
    res.json(await sessionFor(tokens));
  }));

  const json = express.json({ limit: "8mb" });
  const api = (method, p, fn) => router[method]("/api/admin" + p, json, admin(fn));

  api("get", "/me", async (req, res, c, user) => ({
    email: user.email, admin: true,
    stripeConfigured: !!stripe && !!stripeWebhookSecret,
  }));

  // Small numbers for the sidebar badges and the pilot card. One round trip, read-only.
  api("get", "/counts", async (req, res, c) => {
    const r = (await c.query(`select
      (select count(*) from members)::int as members,
      (select count(*) from members where subscription_status in ('active','trialing') and plan_source is distinct from 'comp')::int as paying,
      (select count(*) from members where plan_source = 'comp')::int as founders,
      (select count(distinct member_phone) from support_messages where direction = 'in' and handled is not true)::int as support_open,
      (select count(*) from registration_followups where status not in ('done','dismissed'))::int as followups_open,
      (select count(*) from members where cadence_data->>'formation' = 'true' and coalesce(cadence_data->>'formationStatus','') <> 'filed')::int as formation_open,
      (select count(*) from launch_items where status <> 'done')::int as launch_open`)).rows[0];
    return { ...r, foundingLimit: FOUNDING_LIMIT };
  });

  // People who asked for the formation service. The bot's six intake answers live in members.cadence_data.formationIntake.
  api("get", "/formation", async (req, res, c) => {
    const r = await c.query(`select m.phone, m.first_name, m.email, m.state, m.entity_type, m.business_name, m.onboarding_step, m.created_at, m.last_active,
        m.cadence_data->'formationIntake' as intake, m.cadence_data->>'formationStatus' as fstatus
      from members m where m.cadence_data->>'formation' = 'true' order by m.created_at desc limit 500`);
    return { rows: r.rows };
  });

  /* ───────── members ───────── */
  api("get", "/members", async (req, res, c) => {
    const q = textOrNull(req.query.q), status = textOrNull(req.query.status), plan = textOrNull(req.query.plan);
    if (status && !STATUSES.includes(status)) throw bad("Unknown registration status");
    await c.query("select ff_expire_comps()");
    const act = textOrNull(req.query.activity);
    const founders = req.query.founder === "1";
    if (act && !['active', 'inactive'].includes(act)) throw bad('activity must be active or inactive');
    const lim = Math.min(Math.max(parseInt(req.query.limit, 10) || 200, 1), 1000);
    const r = await c.query(`
      select ${MEMBER_COLS},
        (select count(*) from referrals r where r.inviter_phone = m.phone)::int as invited_count,
        (select r.inviter_phone from referrals r where r.invitee_phone = m.phone) as invited_by
      from members m
      where ($1::text is null or m.phone ilike $1 or m.first_name ilike $1 or m.email ilike $1 or m.business_name ilike $1)
        and ($2::text is null or m.registration_status = $2)
        and ($3::text is null or m.plan = $3)
        and ($5::text is null or ($5 = 'active' and m.last_active >= now() - interval '30 days')
             or ($5 = 'inactive' and (m.last_active is null or m.last_active < now() - interval '30 days')))
        and (not $6::boolean or m.plan_source = 'comp')
      order by m.last_active desc nulls last, m.created_at desc nulls last limit $4`,
      [q ? `%${q}%` : null, status, plan, lim, act, founders]);
    const total = (await c.query("select count(*)::int n from members")).rows[0].n;
    return { total, members: r.rows };
  });

  // The note a founding member receives. States the real limit and any end date; makes no promise beyond what was granted.
  const founderText = (m) => {
    const name = (m.first_name || "").trim();
    const until = m.comp_until ? new Date(m.comp_until + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }) : null;
    return `Hi${name ? " " + name : ""}, it's Cadence from FileFirm. Good news: you're one of our first ${FOUNDING_LIMIT} founding members, so FileFirm is free for you${until ? " through " + until : ""}, with no payment needed. Founding spots are limited to the first ${FOUNDING_LIMIT} members, and I'm so glad you're one of them. Reply HELP any time.`;
  };

  // Founding members: complimentary FileFirm access that you grant by hand, capped, and never counted as revenue.
  api("post", "/members/:phone/founding", async (req, res, c, user) => {
    await c.query("select ff_expire_comps()");
    const phone = phoneOr400(req.params.phone, "phone");
    const m = (await c.query("select phone, plan_source, subscription_status from members where phone = $1", [phone])).rows[0];
    if (!m) throw new HttpError(404, "No such member.");
    if (["active", "trialing"].includes(m.subscription_status)) throw new HttpError(409, "This member already pays for a plan, so there is nothing to give.");
    const b = req.body || {};
    const until = b.until ? asDate(b.until, "until") : null;
    if (b.until && !until) throw bad("Pick a valid end date, or leave it blank for no end date.");
    if (until && until <= new Date().toISOString().slice(0, 10)) throw bad("The end date must be in the future.");
    if (m.plan_source !== "comp") {
      const used = (await c.query("select count(*)::int n from members where plan_source = 'comp'")).rows[0].n;
      if (used >= FOUNDING_LIMIT) throw new HttpError(409, `All ${FOUNDING_LIMIT} founding spots are in use.`);
    }
    await c.query(`update members set plan = 'filefirm', plan_source = 'comp', comp_until = $2, comp_note = $3, comp_granted_at = coalesce(comp_granted_at, now()) where phone = $1`,
      [phone, until, textOrNull(b.note)]);
    await audit(c, user, "founding.grant", phone, { until });
    return { ok: true };
  });
  api("post", "/members/:phone/founding/message", async (req, res, c, user) => {
    if (!sendSms) throw new HttpError(503, "Texting is not set up on the server (Twilio settings are missing).");
    const phone = phoneOr400(req.params.phone, "phone");
    const m = (await c.query(`select ${MEMBER_COLS}, coalesce((to_jsonb(m)->>'opted_out')::boolean, false) as opted_out from members m where m.phone = $1`, [phone])).rows[0];
    if (!m) throw new HttpError(404, "No such member.");
    if (m.plan_source !== "comp") throw new HttpError(409, "This member is not a founding member.");
    if (m.opted_out) throw new HttpError(409, "This member has opted out of texts (STOP), so no message was sent.");
    const prior = (await c.query("select max(at) as at from admin_audit where action = 'founding.message' and target = $1", [phone])).rows[0].at;
    if (prior && !(req.body && req.body.again)) throw new HttpError(409, "This member was already sent the founder message.");
    try { await sendSms(phone, founderText(m)); }
    catch (e) { throw new HttpError(502, "The text could not be sent: " + String(e.message || e).slice(0, 160)); }
    await audit(c, user, "founding.message", phone, null);
    return { ok: true };
  });
  api("delete", "/members/:phone/founding", async (req, res, c, user) => {
    const phone = phoneOr400(req.params.phone, "phone");
    const r = await c.query(`update members set plan = 'free', plan_source = 'stripe', comp_until = null, comp_note = null, comp_granted_at = null
      where phone = $1 and plan_source = 'comp' returning phone`, [phone]);
    if (!r.rows.length) throw new HttpError(404, "This member does not have founding access.");
    await audit(c, user, "founding.revoke", phone, null);
    return { ok: true };
  });

  // Member activity and mix. Active = texted the bot in the last 30 days; Inactive = longer ago, or never.
  api("get", "/members/insights", async (req, res, c) => {
    const one = async (sql) => (await c.query(sql)).rows;
    const [t] = await one(`select count(*)::int total,
      count(*) filter (where last_active >= now() - interval '7 days')::int active7,
      count(*) filter (where last_active >= now() - interval '30 days')::int active30,
      count(*) filter (where last_active is null or last_active < now() - interval '30 days')::int inactive,
      count(*) filter (where onboarding_step >= 12)::int finished,
      count(*) filter (where coalesce(onboarding_step,0) < 12)::int unfinished,
      coalesce(round(avg(now()::date - created_at::date))::int, 0) as avg_days from members`);
    const source = await one("select coalesce(signup_source,'unknown') as k, count(*)::int n from members group by 1 order by 2 desc");
    const states = await one("select coalesce(nullif(state,''),'Not given') as k, count(*)::int n from members group by 1 order by 2 desc limit 8");
    const entity = await one("select coalesce(nullif(entity_type,''),'Not given') as k, count(*)::int n from members group by 1 order by 2 desc limit 8");
    const plan = await one("select coalesce(plan,'free') as k, count(*)::int n from members group by 1 order by 2 desc");
    const reg = await one("select registration_status as k, count(*)::int n from members group by 1 order by 2 desc");
    const stuck = await one("select onboarding_step as k, count(*)::int n from members where coalesce(onboarding_step,0) < 12 group by 1 order by 2 desc, 1 limit 6");
    const cohorts = await one(`select to_char(date_trunc('month', created_at),'YYYY-MM') as month, count(*)::int joined,
      count(*) filter (where last_active >= now() - interval '30 days')::int still_active
      from members where created_at >= date_trunc('month', now()) - interval '5 months' group by 1 order by 1`);
    const quiet = await one(`select phone, first_name, business_name, last_active, onboarding_step, plan
      from members where last_active < now() - interval '30 days' and coalesce(plan,'free') <> 'free' order by last_active limit 10`);
    return { totals: t, source, states, entity, plan, registration: reg, stuckSteps: stuck, cohorts, quietPaying: quiet };
  });
  // Five retention checks: where setup is abandoned, who is going quiet, STOP opt-outs, paid cancellations, and
  // whether people come back after their first week. The STOP-by-month and come-back checks only have data from the
  // day the activity log was switched on, and say so instead of guessing.
  api("get", "/retention", async (req, res, c) => {
    const one = async (sql, args) => (await c.query(sql, args)).rows;
    const total = (await one("select count(*)::int n from members"))[0].n;
    // 1. Setup funnel: how many reached each of the 12 questions.
    const reached = await one("select s::int as step, (select count(*)::int from members where coalesce(onboarding_step,0) >= s) as n from generate_series(1,12) s order by 1");
    // 2. Going quiet: finished setup, then stopped texting.
    const quietCounts = (await one(`select
        count(*) filter (where last_active < now() - interval '14 days')::int d14,
        count(*) filter (where last_active < now() - interval '30 days')::int d30,
        count(*) filter (where last_active < now() - interval '60 days')::int d60,
        count(*) filter (where last_active is null)::int never
      from members where onboarding_step >= 12`))[0];
    const goingQuiet = await one(`select phone, first_name, business_name, last_active, plan from members
      where onboarding_step >= 12 and last_active < now() - interval '14 days' and last_active >= now() - interval '30 days'
      order by last_active limit 15`);
    // 3. STOP opt-outs.
    const optedOut = (await one("select count(*)::int n from members where (to_jsonb(members)->>'opted_out')::boolean is true"))[0].n;
    const tracked = (await one("select min(at) as since, count(*)::int n from member_activity"))[0];
    const optMonths = await one(`select to_char(date_trunc('month', at),'YYYY-MM') as month,
        count(*) filter (where kind='opt_out')::int stops, count(*) filter (where kind='opt_in')::int starts
      from member_activity where kind in ('opt_out','opt_in') group by 1 order by 1 desc limit 6`);
    // 4. Paid cancellations and at-risk subscriptions.
    const subs = (await one(`select
        count(*) filter (where subscription_status in ('active','trialing') and cancel_at_period_end)::int scheduled_to_cancel,
        count(*) filter (where subscription_status in ('past_due','unpaid'))::int payment_trouble,
        count(*) filter (where subscription_status = 'canceled')::int canceled,
        count(*) filter (where subscription_status in ('active','trialing'))::int active
      from members`))[0];
    const cancelMonths = await one(`select to_char(date_trunc('month', received_at),'YYYY-MM') as month, count(*)::int n
      from stripe_events where type = 'customer.subscription.deleted' and status = 'applied' group by 1 order by 1 desc limit 6`);
    const atRisk = await one(`select phone, first_name, plan, subscription_status, cancel_at_period_end, current_period_end from members
      where (subscription_status in ('active','trialing') and cancel_at_period_end) or subscription_status in ('past_due','unpaid')
      order by current_period_end nulls last limit 15`);
    // 5. Do people come back after their first week? Only members who joined after the log was switched on can be judged.
    let back = { eligible: 0, returned: 0 };
    if (tracked.since) {
      back = (await one(`select count(*)::int eligible,
          count(*) filter (where exists (select 1 from member_activity a where a.phone = m.phone and a.kind = 'inbound' and a.at >= m.created_at + interval '7 days'))::int returned
        from members m where m.created_at >= $1 and m.created_at <= now() - interval '14 days'`, [tracked.since]))[0];
    }
    return { total, funnel: reached, quiet: quietCounts, goingQuiet, optedOut, activityTrackedSince: tracked.since, activityRows: tracked.n, optMonths,
      subscriptions: subs, cancelMonths, atRisk, comeBack: back };
  });
  // Funnel by channel: where each signup came from, how many finished setup, how many pay, and whether the one-time
  // nudge brought anyone back. Reads the attribution columns through to_jsonb so it still loads before the migration.
  api("get", "/funnel", async (req, res, c) => {
    const days = Math.min(Math.max(parseInt(req.query.days, 10) || 90, 1), 3650);
    const rows = (await c.query(`
      with m as (
        select *,
          nullif(btrim(to_jsonb(members)->>'signup_ref_code'), '') as ref_code,
          nullif(btrim(to_jsonb(members)->'signup_utm'->>'source'), '') as utm_source,
          nullif(btrim(to_jsonb(members)->'signup_utm'->>'campaign'), '') as utm_campaign,
          (to_jsonb(members)->>'signup_nudged_at')::timestamptz as nudged_at
        from members where created_at >= now() - ($1::int * interval '1 day'))
      select case when ref_code is not null then 'Link: ' || upper(ref_code)
                  when utm_source is not null then 'Campaign: ' || utm_source || coalesce(' / ' || utm_campaign, '')
                  else 'Direct: ' || coalesce(signup_source, 'unknown') end as channel,
        count(*)::int as signups,
        count(*) filter (where coalesce(onboarding_step,0) >= 12)::int as finished,
        count(*) filter (where subscription_status in ('active','trialing'))::int as paying,
        count(*) filter (where nudged_at is not null)::int as nudged,
        count(*) filter (where nudged_at is not null and coalesce(onboarding_step,0) >= 12)::int as nudged_finished
      from m group by 1 order by signups desc, 1 limit 50`, [days])).rows;
    const t = rows.reduce((a, r) => ({ signups: a.signups + r.signups, finished: a.finished + r.finished, paying: a.paying + r.paying, nudged: a.nudged + r.nudged, nudged_finished: a.nudged_finished + r.nudged_finished }), { signups: 0, finished: 0, paying: 0, nudged: 0, nudged_finished: 0 });
    return { days, channels: rows, totals: t };
  });
  /* ───────── growth: month-by-month signups, paying, cancellations, spend and cost per customer ───────── */
  // Paying history is rebuilt from the Stripe events this server has recorded. It cannot see anything from before the
  // webhook was connected, and founding (free) members never appear because they have no subscription.
  api("get", "/growth", async (req, res, c) => {
    const months = 6;
    const grid = (await c.query(`select to_char(d, 'YYYY-MM') as month from generate_series(date_trunc('month', now()) - interval '${months - 1} months', date_trunc('month', now()), interval '1 month') d order by 1`)).rows.map((r) => r.month);
    const cohort = (await c.query(`select to_char(date_trunc('month', created_at), 'YYYY-MM') as month, count(*)::int signups,
        count(*) filter (where coalesce(onboarding_step,0) >= 12)::int finished from members
        where created_at >= date_trunc('month', now()) - interval '${months - 1} months' group by 1`)).rows;
    // A member counts as "new paying" in the month of their first paid event; "canceled" in the month their subscription ended.
    const firstPaid = (await c.query(`select to_char(date_trunc('month', received_at), 'YYYY-MM') as month, count(*)::int n from (
        select member_phone, min(received_at) as received_at from stripe_events
        where status = 'applied' and member_phone is not null and type in ('checkout.session.completed','customer.subscription.created')
        group by member_phone) x group by 1`)).rows;
    const canceled = (await c.query(`select to_char(date_trunc('month', received_at), 'YYYY-MM') as month, count(distinct member_phone)::int n from stripe_events
        where status = 'applied' and type = 'customer.subscription.deleted' and member_phone is not null group by 1`)).rows;
    const now = (await c.query(`select count(*) filter (where m.subscription_status in ('active','trialing'))::int paying,
        coalesce(sum(case when m.subscription_status not in ('active','trialing') or p.amount_cents is null then 0 when p.interval = 'year' then p.amount_cents / 12.0 else p.amount_cents end),0)::float as mrr_cents,
        count(*) filter (where m.subscription_status in ('active','trialing') and p.price_id is null)::int unpriced,
        (select count(*)::int from members) as members
        from members m left join stripe_plans p on p.price_id = m.price_id`)).rows[0];
    // Ask first whether the tables exist: a failed query would abort this request's whole transaction.
    const have = (await c.query("select to_regclass('public.growth_spend') is not null and to_regclass('public.growth_snapshots') is not null as ok")).rows[0].ok;
    let needsSql = !have, spend = [], spendEntries = [], snaps = [];
    if (have) {
      spend = (await c.query(`select to_char(date_trunc('month', spend_date), 'YYYY-MM') as month, sum(amount_cents)::int cents from growth_spend
        where spend_date >= date_trunc('month', now())::date - interval '${months - 1} months' group by 1`)).rows;
      spendEntries = (await c.query("select id, spend_date::text as spend_date, amount_cents, channel, note from growth_spend order by spend_date desc, created_at desc limit 50")).rows;
      await c.query(`insert into growth_snapshots (snap_date, paying, mrr_cents, members)
        values ((now() at time zone 'America/New_York')::date, $1, $2, $3)
        on conflict (snap_date) do update set paying = excluded.paying, mrr_cents = excluded.mrr_cents, members = excluded.members, taken_at = now()`,
        [now.paying, Math.round(now.mrr_cents), now.members]);
      snaps = (await c.query("select snap_date::text as snap_date, paying, mrr_cents, members from growth_snapshots order by snap_date desc limit 90")).rows.reverse();
    }
    const by = (rows, key) => Object.fromEntries(rows.map((r) => [r.month, r[key]]));
    const sg = by(cohort, "signups"), fn = by(cohort, "finished"), np = by(firstPaid, "n"), cn = by(canceled, "n"), sp = by(spend, "cents");
    // Paying at the end of each month, worked backwards from today: today's count minus what changed in later months.
    const rowsOut = []; let end = now.paying;
    for (let i = grid.length - 1; i >= 0; i--) {
      const mth = grid[i], newN = np[mth] || 0, canN = cn[mth] || 0;
      rowsOut.unshift({ month: mth, signups: sg[mth] || 0, finished: fn[mth] || 0, new_paying: newN, canceled: canN, paying_end: Math.max(0, end), spend_cents: sp[mth] || 0 });
      end = end - newN + canN;
    }
    rowsOut.forEach((r, i) => {
      const start = i === 0 ? Math.max(0, end) : rowsOut[i - 1].paying_end;
      r.paying_start = start;
      r.churn_pct = start > 0 ? Math.round((r.canceled / start) * 1000) / 10 : null;
      r.cost_per_signup_cents = r.spend_cents && r.signups ? Math.round(r.spend_cents / r.signups) : null;
      r.cost_per_paying_cents = r.spend_cents && r.new_paying ? Math.round(r.spend_cents / r.new_paying) : null;
    });
    const eventsSeen = (await c.query("select count(*)::int n, min(received_at) as since from stripe_events")).rows[0];
    // Months before the first recorded Stripe event cannot be judged, so they show a dash instead of a guess.
    // With no events at all and nobody paying, every month is honestly zero.
    const sinceMonth = eventsSeen.since ? new Date(eventsSeen.since).toISOString().slice(0, 7) : null;
    rowsOut.forEach((r) => {
      r.tracked = sinceMonth ? r.month >= sinceMonth : now.paying === 0;
      if (!r.tracked) { r.new_paying = r.canceled = r.paying_end = r.paying_start = r.churn_pct = r.cost_per_paying_cents = null; }
    });
    return { months: rowsOut, now: { paying: now.paying, mrr_cents: Math.round(now.mrr_cents), unpriced: now.unpriced, members: now.members },
      stripeConfigured: !!stripe && !!stripeWebhookSecret, eventsSince: eventsSeen.since, needsSql, spendEntries, snapshots: snaps };
  });
  api("post", "/spend", async (req, res, c, user) => {
    const b = req.body || {};
    const date = asDate(b.spend_date, "spend_date"); if (!date) throw bad("Choose the date you spent it.");
    let cents = b.amount_cents;
    if (cents === undefined || cents === null) { const d = Number(String(b.amount ?? "").replace(/[$,\s]/g, "")); cents = Math.round(d * 100); }
    if (!Number.isInteger(cents) || cents <= 0 || cents > 100000000) throw bad("Amount must be more than $0 and at most $1,000,000.");
    if (!(await c.query("select to_regclass('public.growth_spend') is not null as ok")).rows[0].ok) throw new HttpError(503, "Run the growth SQL file first (20261214000100_growth.sql).");
    const r = await c.query("insert into growth_spend (spend_date, amount_cents, channel, note, created_by) values ($1,$2,$3,$4,$5) returning id", [date, cents, textOrNull(b.channel), textOrNull(b.note), user.id]);
    await audit(c, user, "spend.add", r.rows[0].id, { amount_cents: cents, channel: textOrNull(b.channel) });
    return { id: r.rows[0].id };
  });
  api("delete", "/spend/:id", async (req, res, c, user) => {
    const r = await c.query("delete from growth_spend where id = $1 returning id", [req.params.id]);
    if (!r.rows.length) throw new HttpError(404, "No such entry.");
    await audit(c, user, "spend.delete", req.params.id, null);
    return { ok: true };
  });

  api("get", "/members/:phone", async (req, res, c) => {
    await c.query("select ff_expire_comps()");
    const phone = phoneOr400(req.params.phone, "phone");
    const m = (await c.query(`select ${MEMBER_COLS} from members m where m.phone = $1`, [phone])).rows[0];
    if (!m) throw new HttpError(404, "No such member.");
    const invitees = (await c.query(`
      select r.id as referral_id, r.invitee_phone, r.source, r.note, r.created_at, i.first_name, i.email, i.plan, i.subscription_status,
             coalesce(json_agg(json_build_object('id', w.id, 'status', w.status, 'reward_type', w.reward_type, 'amount_cents', w.amount_cents, 'note', w.note)
                      order by w.created_at) filter (where w.id is not null), '[]') as rewards
        from referrals r join members i on i.phone = r.invitee_phone
        left join referral_rewards w on w.referral_id = r.id
       where r.inviter_phone = $1 group by r.id, i.first_name, i.email, i.plan, i.subscription_status order by r.created_at desc`, [phone])).rows;
    const invitedBy = (await c.query(`select r.id as referral_id, r.inviter_phone, r.source, r.note, p.first_name from referrals r join members p on p.phone = r.inviter_phone where r.invitee_phone = $1`, [phone])).rows[0] || null;
    const followups = (await c.query(`select id, kind, status, to_char(due_date,'YYYY-MM-DD') as due_date, note, created_at, completed_at from registration_followups where member_phone = $1 order by (status in ('done','dismissed')), due_date nulls last, created_at desc`, [phone])).rows;
    const documents = (await c.query("select count(*)::int n from documents where member_phone = $1", [phone])).rows[0].n;
    const docList = (await c.query(`select id, coalesce(doc_type, category) as kind, vendor, to_char(doc_date,'YYYY-MM-DD') as doc_date, amount_cents,
        to_char(due_date,'YYYY-MM-DD') as due_date, summary, status, needs_review, created_at
        from documents where member_phone = $1 order by created_at desc limit 25`, [phone])).rows;
    const deadlines = (await c.query(`select id, title, kind, to_char(due_date,'YYYY-MM-DD') as due_date, amount_cents, status, note, last_reminded_at
        from deadlines where member_phone = $1 and status in ('open','pending','done') order by (status = 'done'), due_date limit 40`, [phone])).rows;
    const sent = (await c.query("select max(at) as at from admin_audit where action = 'founding.message' and target = $1", [phone])).rows[0].at;
    return { member: m, invitees, invitedBy, followups, documents, docList, deadlines, founderMessage: m.plan_source === "comp" ? founderText(m) : null, founderMessageSentAt: sent || null, canText: !!sendSms };
  });

  api("post", "/members/:phone/deadlines", async (req, res, c, user) => {
    const phone = phoneOr400(req.params.phone, "phone");
    const b = req.body || {};
    const title = textOrNull(b.title);
    if (!title) throw bad("Give the deadline a title.");
    const due = asDate(b.due_date, "due_date");
    if (!due) throw bad("Pick a due date.");
    const cents = b.amount_dollars === "" || b.amount_dollars == null ? null : Math.round(Number(b.amount_dollars) * 100);
    if (cents != null && (!Number.isFinite(cents) || cents < 0)) throw bad("Amount must be a positive number.");
    if (!(await c.query("select 1 from members where phone = $1", [phone])).rows.length) throw new HttpError(404, "No such member.");
    const r = await c.query(`insert into deadlines (member_phone, title, kind, due_date, amount_cents, note, status) values ($1,$2,'manual',$3,$4,$5,'open')
      on conflict (member_phone, title, due_date) do nothing returning id`, [phone, title.slice(0, 120), due, cents, textOrNull(b.note)]);
    if (!r.rows.length) throw new HttpError(409, "That deadline already exists.");
    await audit(c, user, "deadline.add", phone, { title, due });
    return { ok: true, id: r.rows[0].id };
  });
  api("patch", "/deadlines/:id", async (req, res, c, user) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) throw bad("Bad deadline id.");
    const st = (req.body || {}).status;
    if (!["open", "done", "dismissed"].includes(st)) throw bad("Status must be open, done or dismissed.");
    const r = await c.query(`update deadlines set status = $2, completed_at = case when $2 = 'done' then now() else null end where id = $1 returning member_phone`, [id, st]);
    if (!r.rows.length) throw new HttpError(404, "No such deadline.");
    await audit(c, user, "deadline." + st, r.rows[0].member_phone, { id });
    return { ok: true };
  });

  api("patch", "/members/:phone", async (req, res, c, user) => {
    const phone = phoneOr400(req.params.phone, "phone");
    const body = req.body || {}, sets = [], vals = [phone];
    for (const [field, kind] of Object.entries(MEMBER_FIELDS)) {
      if (!(field in body)) continue;
      let v = body[field];
      if (kind === "date") v = asDate(v, field);
      else if (kind === "status") { if (!STATUSES.includes(v)) throw bad("Unknown registration status"); }
      else v = textOrNull(v);
      vals.push(v); sets.push(`${field} = $${vals.length}`);
    }
    if (body.verify === true) sets.push("last_verified_at = now()");
    if (!sets.length) throw bad("Nothing to update.");
    const r = await c.query(`update members set ${sets.join(", ")} where phone = $1 returning phone`, vals);
    if (!r.rows.length) throw new HttpError(404, "No such member.");
    await audit(c, user, "member.update", phone, { fields: Object.keys(body) });
    return { ok: true };
  });

  api("patch", "/members/:phone/stripe", async (req, res, c, user) => {     // manual link when auto-matching could not
    const phone = phoneOr400(req.params.phone, "phone");
    const id = textOrNull((req.body || {}).stripe_customer_id);
    if (id && !/^cus_[A-Za-z0-9]+$/.test(id)) throw bad("That does not look like a Stripe customer id (cus_...).");
    const r = await c.query("update members set stripe_customer_id = $2 where phone = $1 returning phone", [phone, id]);
    if (!r.rows.length) throw new HttpError(404, "No such member.");
    await audit(c, user, "member.stripe_link", phone, { stripe_customer_id: id });
    return { ok: true };
  });

  /* ───────── registration follow-ups ───────── */
  api("get", "/followups", async (req, res, c) => {
    const status = textOrNull(req.query.status);
    const r = await c.query(`
      select f.id, f.member_phone, m.first_name, m.business_name, f.kind, f.status, to_char(f.due_date,'YYYY-MM-DD') as due_date, f.note, f.created_at
        from registration_followups f join members m on m.phone = f.member_phone
       where ($1::text is null or f.status = $1)
       order by (f.status in ('done','dismissed')), f.due_date nulls last, f.created_at desc limit 500`, [status]);
    return { followups: r.rows };
  });
  api("post", "/members/:phone/followups", async (req, res, c, user) => {
    const phone = phoneOr400(req.params.phone, "phone"); const b = req.body || {};
    const kind = b.kind || "registration";
    const r = await c.query(
      "insert into registration_followups (member_phone, kind, due_date, note, created_by) values ($1,$2,$3,$4,$5) returning id",
      [phone, kind, asDate(b.due_date, "due_date"), textOrNull(b.note), user.id]);
    await audit(c, user, "followup.create", phone, { id: r.rows[0].id });
    return { id: r.rows[0].id };
  });
  api("patch", "/followups/:id", async (req, res, c, user) => {
    const b = req.body || {}, sets = ["updated_at = now()"], vals = [req.params.id];
    if ("status" in b) {
      if (!FOLLOWUP_STATUSES.includes(b.status)) throw bad("Unknown follow-up status");
      vals.push(b.status); sets.push(`status = $${vals.length}`);
      sets.push(["done", "dismissed"].includes(b.status) ? "completed_at = now()" : "completed_at = null");
    }
    if ("due_date" in b) { vals.push(asDate(b.due_date, "due_date")); sets.push(`due_date = $${vals.length}`); }
    if ("note" in b) { vals.push(textOrNull(b.note)); sets.push(`note = $${vals.length}`); }
    const r = await c.query(`update registration_followups set ${sets.join(", ")} where id = $1 returning id`, vals);
    if (!r.rows.length) throw new HttpError(404, "No such follow-up.");
    await audit(c, user, "followup.update", req.params.id, b);
    return { ok: true };
  });

  /* ───────── referrals & rewards (a signup is NOT a reward) ───────── */
  api("get", "/referrals", async (req, res, c) => {
    const r = await c.query(`
      select r.id, r.inviter_phone, a.first_name as inviter_name, r.invitee_phone, b.first_name as invitee_name,
             b.plan as invitee_plan, b.subscription_status as invitee_subscription, r.source, r.note, r.created_at,
             coalesce(json_agg(json_build_object('id', w.id, 'status', w.status, 'reward_type', w.reward_type, 'amount_cents', w.amount_cents, 'note', w.note)
                      order by w.created_at) filter (where w.id is not null), '[]') as rewards
        from referrals r join members a on a.phone = r.inviter_phone join members b on b.phone = r.invitee_phone
        left join referral_rewards w on w.referral_id = r.id
       group by r.id, a.first_name, b.first_name, b.plan, b.subscription_status order by r.created_at desc limit 1000`);
    return { referrals: r.rows };
  });
  api("post", "/referrals", async (req, res, c, user) => {                 // offline recommendation
    const b = req.body || {};
    const inviter = phoneOr400(b.inviter_phone, "inviter_phone"), invitee = phoneOr400(b.invitee_phone, "invitee_phone");
    if (inviter === invitee) throw bad("A member cannot refer themselves.");
    for (const [label, p] of [["inviter", inviter], ["invitee", invitee]]) {
      if (!(await c.query("select 1 from members where phone = $1", [p])).rows.length) throw new HttpError(404, `The ${label} (${p}) is not a member yet.`);
    }
    const existing = (await c.query("select id, inviter_phone from referrals where invitee_phone = $1", [invitee])).rows[0];
    if (existing && !b.replace) throw new HttpError(409, `${invitee} was already referred by ${existing.inviter_phone}. Send replace:true to reassign.`);
    let id;
    if (existing) { await c.query("update referrals set inviter_phone = $2, source = 'manual', note = $3, created_by = $4 where id = $1", [existing.id, inviter, textOrNull(b.note), user.id]); id = existing.id; }
    else id = (await c.query("insert into referrals (inviter_phone, invitee_phone, source, note, created_by) values ($1,$2,'manual',$3,$4) returning id", [inviter, invitee, textOrNull(b.note), user.id])).rows[0].id;
    await audit(c, user, existing ? "referral.reassign" : "referral.create", id, { inviter, invitee });
    return { id };
  });
  api("delete", "/referrals/:id", async (req, res, c, user) => {
    const r = await c.query("delete from referrals where id = $1 returning inviter_phone, invitee_phone", [req.params.id]);
    if (!r.rows.length) throw new HttpError(404, "No such referral.");
    await audit(c, user, "referral.delete", req.params.id, r.rows[0]);
    return { ok: true };
  });
  api("post", "/referrals/:id/rewards", async (req, res, c, user) => {
    const b = req.body || {};
    if (!REWARD_STATUSES.includes(b.status || "pending")) throw bad("Unknown reward status");
    const cents = b.amount_cents === undefined || b.amount_cents === null || b.amount_cents === "" ? null : parseInt(b.amount_cents, 10);
    if (cents !== null && (!Number.isInteger(cents) || cents < 0)) throw bad("amount_cents must be a whole number, 0 or more");
    if (!(await c.query("select 1 from referrals where id = $1", [req.params.id])).rows.length) throw new HttpError(404, "No such referral.");
    const r = await c.query(
      "insert into referral_rewards (referral_id, status, reward_type, amount_cents, note, decided_by, decided_at) values ($1,$2,$3,$4,$5,$6, now()) returning id",
      [req.params.id, b.status || "pending", textOrNull(b.reward_type), cents, textOrNull(b.note), user.id]);
    await audit(c, user, "reward.create", r.rows[0].id, b);
    return { id: r.rows[0].id };
  });
  api("patch", "/rewards/:id", async (req, res, c, user) => {
    const b = req.body || {}, sets = ["decided_by = $2", "decided_at = now()"], vals = [req.params.id, user.id];
    if ("status" in b) { if (!REWARD_STATUSES.includes(b.status)) throw bad("Unknown reward status"); vals.push(b.status); sets.push(`status = $${vals.length}`); }
    if ("reward_type" in b) { vals.push(textOrNull(b.reward_type)); sets.push(`reward_type = $${vals.length}`); }
    if ("note" in b) { vals.push(textOrNull(b.note)); sets.push(`note = $${vals.length}`); }
    if ("amount_cents" in b) {
      const n = b.amount_cents === null || b.amount_cents === "" ? null : parseInt(b.amount_cents, 10);
      if (n !== null && (!Number.isInteger(n) || n < 0)) throw bad("amount_cents must be a whole number, 0 or more");
      vals.push(n); sets.push(`amount_cents = $${vals.length}`);
    }
    const r = await c.query(`update referral_rewards set ${sets.join(", ")} where id = $1 returning id`, vals);
    if (!r.rows.length) throw new HttpError(404, "No such reward.");
    await audit(c, user, "reward.update", req.params.id, b);
    return { ok: true };
  });

  /* ───────── support inbox ───────── */
  api("get", "/support", async (req, res, c) => {
    const rows = (await c.query(`select s.id, s.member_phone, s.direction, s.body, s.channel, s.handled, s.created_at, m.first_name, m.business_name
      from support_messages s left join members m on m.phone = s.member_phone
      where s.created_at > now() - interval '60 days' order by s.created_at desc, s.id desc limit 500`)).rows;
    const by = new Map();
    for (const r of rows) {
      if (!by.has(r.member_phone)) by.set(r.member_phone, { phone: r.member_phone, first_name: r.first_name, business_name: r.business_name, open: 0, last: r.created_at, messages: [] });
      const t = by.get(r.member_phone);
      if (r.direction === "in" && !r.handled) t.open++;
      t.messages.unshift({ id: r.id, direction: r.direction, body: r.body, channel: r.channel, created_at: r.created_at });
    }
    const threads = [...by.values()].sort((a, b) => (b.open > 0) - (a.open > 0) || (a.last < b.last ? 1 : -1));
    return { open: threads.reduce((n, t) => n + t.open, 0), sendConfigured: !!sendSms, threads };
  });
  api("post", "/support/:phone/reply", async (req, res, c, user) => {
    const phone = phoneOr400(req.params.phone, "phone");
    const text = textOrNull((req.body || {}).body);
    if (!text) throw bad("Write a reply first.");
    if (text.length > 1000) throw bad("Keep the reply under 1000 characters.");
    if (!sendSms) throw new HttpError(503, "Texting is not set up on the server (Twilio variables are missing).");
    const m = (await c.query("select opted_out from members where phone = $1", [phone])).rows[0];
    if (!m) throw new HttpError(404, "No such member.");
    if (m.opted_out) throw new HttpError(409, "This member has opted out of texts, so nothing was sent.");
    try { await sendSms(phone, text); } catch (e) { throw new HttpError(502, "The text could not be sent: " + String(e.message).slice(0, 120)); }
    await c.query("insert into support_messages (member_phone, direction, body, channel, handled) values ($1,'out',$2,'backoffice',true)", [phone, text]);
    await c.query("update support_messages set handled = true where member_phone = $1 and direction = 'in' and not handled", [phone]);
    await audit(c, user, "support.reply", phone, { chars: text.length });
    return { ok: true };
  });
  api("post", "/support/:phone/close", async (req, res, c, user) => {
    const phone = phoneOr400(req.params.phone, "phone");
    await c.query("update support_messages set handled = true where member_phone = $1 and direction = 'in' and not handled", [phone]);
    await audit(c, user, "support.close", phone, null);
    return { ok: true };
  });

  /* ───────── billing (read-only view of what Stripe told us) ───────── */
  api("get", "/billing", async (req, res, c) => {
    const plans = (await c.query("select price_id, nickname, plan_key, interval, amount_cents, currency, active, synced_at from stripe_plans order by active desc, amount_cents nulls last")).rows;
    const byPlan = (await c.query("select coalesce(plan,'free') as plan, coalesce(subscription_status,'none') as subscription_status, count(*)::int as n from members group by 1,2 order by 1,2")).rows;
    const events = (await c.query("select event_id, type, status, member_phone, detail, received_at from stripe_events where status in ('unmatched','error') order by received_at desc limit 25")).rows;
    const recent = (await c.query("select count(*)::int n from stripe_events")).rows[0].n;
    return { stripeConfigured: !!stripe && !!stripeWebhookSecret, plans, byPlan, problemEvents: events, eventsReceived: recent };
  });
  api("post", "/billing/sync-plans", async (req, res, c, user) => {
    if (!stripe) throw new HttpError(503, "STRIPE_SECRET_KEY is not set on the server yet.");
    const n = await syncPlans(c, stripe);
    await audit(c, user, "stripe.sync_plans", null, { prices: n });
    return { synced: n };
  });
  api("patch", "/billing/plans/:priceId", async (req, res, c, user) => {
    const key = (req.body || {}).plan_key;
    if (key !== null && !["free", "filefirm", "pro"].includes(key)) throw bad("plan_key must be free, filefirm, pro or null");
    const r = await c.query("update stripe_plans set plan_key = $2 where price_id = $1 returning price_id", [req.params.priceId, key]);
    if (!r.rows.length) throw new HttpError(404, "No such price. Sync plans from Stripe first.");
    await audit(c, user, "stripe.map_plan", req.params.priceId, { plan_key: key });
    return { ok: true };
  });

  /* ───────── revenue: members, subscription run-rate (from Stripe) and income you record by hand ───────── */
  const INCOME_TYPES = ["ads", "sponsor", "partner", "affiliate", "services", "other"];
  api("get", "/revenue", async (req, res, c) => {
    await c.query("select ff_expire_comps()");
    const months = 6;
    const m = (await c.query(`select count(*)::int total,
        count(*) filter (where created_at >= now() - interval '30 days')::int new30,
        count(*) filter (where last_active >= now() - interval '7 days')::int active7,
        count(*) filter (where last_active >= now() - interval '30 days')::int active30 from members`)).rows[0];
    const signups = (await c.query(`select to_char(date_trunc('month', created_at), 'YYYY-MM') as month, count(*)::int n from members
        where created_at >= date_trunc('month', now()) - interval '${months - 1} months' group by 1 order by 1`)).rows;
    // Run-rate from active/trialing subscriptions at the price Stripe reported; yearly prices are spread over 12 months.
    const subs = (await c.query(`select coalesce(p.plan_key, m.plan, 'free') as plan, count(*)::int n,
        sum(case when p.amount_cents is null then 0 when p.interval = 'year' then p.amount_cents / 12.0 else p.amount_cents end)::float as mrr_cents,
        count(*) filter (where p.price_id is null)::int as unpriced
        from members m left join stripe_plans p on p.price_id = m.price_id
        where m.subscription_status in ('active','trialing') group by 1 order by 1`)).rows;
    const priced = (await c.query("select count(*)::int n from stripe_plans where amount_cents is not null")).rows[0].n;
    const byType = (await c.query(`select source_type, sum(amount_cents)::int cents, count(*)::int n from income_entries
        where entry_date >= date_trunc('month', now())::date - interval '${months - 1} months' group by 1 order by 2 desc`)).rows;
    const byMonth = (await c.query(`select to_char(date_trunc('month', entry_date), 'YYYY-MM') as month, source_type, sum(amount_cents)::int cents from income_entries
        where entry_date >= date_trunc('month', now())::date - interval '${months - 1} months' group by 1, 2 order by 1`)).rows;
    const thisMonth = (await c.query("select coalesce(sum(amount_cents),0)::int cents from income_entries where date_trunc('month', entry_date) = date_trunc('month', now())")).rows[0].cents;
    const entries = (await c.query("select id, entry_date::text as entry_date, amount_cents, source_type, source_name, note from income_entries order by entry_date desc, created_at desc limit 50")).rows;
    const founding = (await c.query("select count(*)::int used from members where plan_source = 'comp'")).rows[0].used;
    return { founding: { used: founding, limit: FOUNDING_LIMIT }, members: m, signups, subscriptions: subs, stripeConfigured: !!stripe && !!stripeWebhookSecret, pricesSynced: priced, incomeByType: byType, incomeByMonth: byMonth, incomeThisMonth: thisMonth, entries };
  });
  api("post", "/income", async (req, res, c, user) => {
    const b = req.body || {};
    const date = asDate(b.entry_date, "entry_date"); if (!date) throw bad("Choose the date the money came in.");
    if (!INCOME_TYPES.includes(b.source_type)) throw bad("source_type must be one of: " + INCOME_TYPES.join(", "));
    let cents = b.amount_cents;
    if (cents === undefined || cents === null) { const d = Number(String(b.amount ?? "").replace(/[$,\s]/g, "")); cents = Math.round(d * 100); }
    if (!Number.isInteger(cents) || cents <= 0 || cents > 100000000) throw bad("Amount must be more than $0 and at most $1,000,000.");
    const r = await c.query("insert into income_entries (entry_date, amount_cents, source_type, source_name, note, created_by) values ($1,$2,$3,$4,$5,$6) returning id",
      [date, cents, b.source_type, textOrNull(b.source_name), textOrNull(b.note), user.id]);
    await audit(c, user, "income.add", r.rows[0].id, { amount_cents: cents, source_type: b.source_type });
    return { id: r.rows[0].id };
  });
  api("delete", "/income/:id", async (req, res, c, user) => {
    const r = await c.query("delete from income_entries where id = $1 returning id", [req.params.id]);
    if (!r.rows.length) throw new HttpError(404, "No such entry.");
    await audit(c, user, "income.delete", req.params.id, null);
    return { ok: true };
  });

  /* ───────── import the entries saved in the old browser-based Back Office ───────── */
  async function planImport(c, payload) {
    const { rows, skipped, duplicates, found } = normalizeAll(payload);
    const existing = new Map();
    if (rows.length) for (const r of (await c.query(`select phone, first_name, email, business_name, to_char(business_start_date,'YYYY-MM-DD') as business_start_date,
        registration_status, to_char(next_due_date,'YYYY-MM-DD') as next_due_date, last_verified_at, admin_notes from members where phone = any($1::text[])`, [rows.map((r) => r.phone)])).rows) existing.set(r.phone, r);
    const haveFollowup = new Set();
    if (rows.length) for (const f of (await c.query("select member_phone, note from registration_followups where member_phone = any($1::text[])", [rows.map((r) => r.phone)])).rows) haveFollowup.add(f.member_phone + "|" + f.note);
    const creates = [], updates = [], unchanged = [], conflicts = [];
    for (const r of rows) {
      const e = existing.get(r.phone);
      if (!e) { creates.push(r); continue; }
      const fill = {};
      // Only EMPTY fields are filled. Anything already set is kept and any difference is reported.
      const tryFill = (field, val, current, empty) => { if (val == null) return; if (empty(current)) fill[field] = val; else if (String(current) !== String(val)) conflicts.push({ phone: r.phone, field, kept: String(current), imported: String(val) }); };
      const blank = (v) => v === null || v === undefined || v === "";
      tryFill("first_name", r.first_name, e.first_name, blank);
      tryFill("email", r.email, e.email, blank);
      tryFill("business_name", r.business_name, e.business_name, blank);
      tryFill("business_start_date", r.business_start_date, e.business_start_date, blank);
      tryFill("next_due_date", r.next_due_date, e.next_due_date, blank);
      tryFill("last_verified_at", r.last_verified, e.last_verified_at, blank);
      tryFill("registration_status", r.registration_status, e.registration_status, (v) => v === "unknown" || blank(v));
      // joined date is deliberately never applied to an existing member: their real signup date stays.
      if (r.note && !(e.admin_notes || "").includes(r.note)) fill.note = r.note;
      if (r.follow_up && !haveFollowup.has(r.phone + "|" + r.follow_up)) fill.follow_up = r.follow_up;   // re-imports never duplicate
      if (Object.keys(fill).length) updates.push({ phone: r.phone, fill }); else unchanged.push(r.phone);
    }
    return { found, duplicates, skipped, creates, updates, unchanged, conflicts };
  }
  const summarize = (p) => ({ recordsFound: p.found, duplicatesInFile: p.duplicates, willCreate: p.creates.length, willUpdate: p.updates.length, unchanged: p.unchanged.length, skipped: p.skipped.length, conflicts: p.conflicts.length });

  api("post", "/import/preview", async (req, res, c) => {
    const p = await planImport(c, (req.body || {}).payload);
    return { summary: summarize(p), creates: p.creates.slice(0, 50), updates: p.updates.slice(0, 50), skipped: p.skipped.slice(0, 50), conflicts: p.conflicts.slice(0, 100) };
  });
  api("post", "/import/commit", async (req, res, c, user) => {
    const { payload, filename } = req.body || {};
    if (payload === undefined) throw bad("Nothing to import.");
    const p = await planImport(c, payload);
    // Keep the untouched original first, so nothing is ever lost even if mapping missed something.
    const batch = (await c.query("insert into backoffice_imports (filename, summary, raw, created_by) values ($1,$2,$3,$4) returning id",
      [textOrNull(filename), JSON.stringify(summarize(p)), JSON.stringify(payload), user.id])).rows[0].id;
    for (const r of p.creates) {
      await c.query(`insert into members (phone, first_name, email, business_name, business_start_date, registration_status, next_due_date, last_verified_at, admin_notes, signup_source, created_at, onboarding_step, plan)
                     values ($1,$2,$3,$4,$5,coalesce($6,'unknown'),$7,$8,$9,'import',coalesce($10::timestamptz, now()),0,'free')`,
        [r.phone, r.first_name, r.email, r.business_name, r.business_start_date, r.registration_status, r.next_due_date, r.last_verified, r.note ? `[Imported] ${r.note}` : null, r.joined]);
      if (r.follow_up) await c.query("insert into registration_followups (member_phone, note, created_by) values ($1,$2,$3)", [r.phone, r.follow_up, user.id]);
    }
    for (const u of p.updates) {
      const f = u.fill, sets = [], vals = [u.phone];
      for (const k of ["first_name", "email", "business_name", "business_start_date", "next_due_date", "registration_status"]) if (k in f) { vals.push(f[k]); sets.push(`${k} = $${vals.length}`); }
      if ("last_verified_at" in f) { vals.push(f.last_verified_at); sets.push(`last_verified_at = $${vals.length}::date`); }
      if (f.note) { vals.push(`[Imported] ${f.note}`); sets.push(`admin_notes = case when coalesce(admin_notes,'') = '' then $${vals.length} else admin_notes || E'\\n' || $${vals.length} end`); }
      if (sets.length) await c.query(`update members set ${sets.join(", ")} where phone = $1`, vals);
      if (f.follow_up) await c.query("insert into registration_followups (member_phone, note, created_by) values ($1,$2,$3)", [u.phone, f.follow_up, user.id]);
    }
    await audit(c, user, "import.commit", batch, summarize(p));
    return { importId: batch, summary: summarize(p), skipped: p.skipped, conflicts: p.conflicts };
  });

  /* ───────── launch checklist & audit trail ───────── */
  api("get", "/launch", async (req, res, c) => ({ items: (await c.query("select id, title, status, notes, sort from launch_items order by sort, title")).rows }));
  api("patch", "/launch/:id", async (req, res, c, user) => {
    const b = req.body || {}, sets = ["updated_at = now()"], vals = [req.params.id];
    if ("status" in b) { if (!["todo", "in_progress", "blocked", "done"].includes(b.status)) throw bad("Unknown status"); vals.push(b.status); sets.push(`status = $${vals.length}`); }
    if ("notes" in b) { vals.push(textOrNull(b.notes)); sets.push(`notes = $${vals.length}`); }
    const r = await c.query(`update launch_items set ${sets.join(", ")} where id = $1 returning id`, vals);
    if (!r.rows.length) throw new HttpError(404, "No such item.");
    await audit(c, user, "launch.update", req.params.id, b);
    return { ok: true };
  });
  api("get", "/audit", async (req, res, c) => ({ entries: (await c.query("select id, at, action, target, detail from admin_audit order by id desc limit 100")).rows }));

  /* ───────── Stripe webhook: raw body + signature check, no admin token (Stripe can't send one) ───────── */
  router.post("/webhooks/stripe", express.raw({ type: "application/json", limit: "1mb" }), wrap(async (req, res) => {
    if (!stripe || !stripeWebhookSecret) return res.status(503).json({ error: "Stripe webhook is not configured." });
    let event;
    try { event = stripe.webhooks.constructEvent(req.body, req.headers["stripe-signature"], stripeWebhookSecret); }
    catch (_) { return res.status(400).json({ error: "Invalid signature." }); }
    const result = await withSystem((c) => handleVerifiedEvent(c, event, { stripe }));
    res.json({ received: true, duplicate: !!result.duplicate });
  }));

  return router;
}

// Mounts the API and the static UI. Called from index.js BEFORE the global body parsers,
// because the webhook needs the raw body and the importer needs a larger JSON limit.
function mountBackOffice(app, opts) {
  app.use(createBackOffice(opts));
  const ui = path.join(__dirname, "public");
  app.use("/backoffice", (req, res, next) => {
    res.set({ "X-Robots-Tag": "noindex, nofollow", "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" });
    next();
  }, express.static(ui));
}

// Production wiring from environment variables. Returns null-ish options (→ 503s) when not configured.
function optionsFromEnv(env = process.env) {
  const url = env.SUPABASE_URL, anon = env.SUPABASE_ANON_KEY, dbUrl = env.SUPABASE_DB_URL;
  let pool = null, verifyToken = null, login = null, refresh = null, setPassword = null;
  if (url && anon && dbUrl) {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: dbUrl, ssl: { rejectUnauthorized: false }, max: 5 });
    pool.on("error", (e) => console.error("[backoffice] pool error:", e.message));
    const cache = new Map();
    verifyToken = async (token) => {
      const hit = cache.get(token); if (hit && hit.exp > Date.now()) return hit.user;
      const r = await fetch(`${url}/auth/v1/user`, { headers: { apikey: anon, Authorization: `Bearer ${token}` } });
      if (!r.ok) return null;
      const u = await r.json(); const user = u && u.id ? { id: u.id, email: u.email } : null;
      if (user) { cache.set(token, { user, exp: Date.now() + 30000 }); if (cache.size > 200) cache.clear(); }
      return user;
    };
    const grant = async (qs, body) => {
      const r = await fetch(`${url}/auth/v1/token?grant_type=${qs}`, { method: "POST", headers: { apikey: anon, "Content-Type": "application/json" }, body: JSON.stringify(body) });
      return r.ok ? r.json() : null;
    };
    setPassword = async (token, password) => {
      const r = await fetch(`${url}/auth/v1/user`, { method: "PUT", headers: { apikey: anon, Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ password }) });
      return r.ok;
    };
    login = (email, password) => grant("password", { email, password });
    refresh = (refresh_token) => grant("refresh_token", { refresh_token });
  }
  let stripe = null;
  if (env.STRIPE_SECRET_KEY || env.STRIPE_WEBHOOK_SECRET) stripe = require("stripe")(env.STRIPE_SECRET_KEY || "sk_not_set");
  let sendSms = null;   // lets the owner answer a support question from Back Office
  if (env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_PHONE_NUMBER) {
    const tw = require("twilio")(env.TWILIO_ACCOUNT_SID, env.TWILIO_AUTH_TOKEN);
    sendSms = (to, body) => tw.messages.create({ body, from: env.TWILIO_PHONE_NUMBER, to });
  }
  return { pool, verifyToken, login, refresh, setPassword, stripe, stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET || null, sendSms };
}

module.exports = { createBackOffice, mountBackOffice, optionsFromEnv };
