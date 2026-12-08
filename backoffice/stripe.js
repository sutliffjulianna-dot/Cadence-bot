// Stripe → members. Called from the webhook route after the signature is verified.
// Records every event once (idempotent), and never guesses: unmatched events are kept and shown.

const { normalizePhone } = require("./importer");
const BAD_STATUSES = new Set(["canceled", "unpaid", "incomplete_expired"]);

function periodEnd(sub) {
  const t = sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end;
  return t ? new Date(t * 1000).toISOString() : null;
}

async function findMember(db, { customer, phone, email, stripe }) {
  if (customer) {
    const r = await db.query("select phone from members where stripe_customer_id = $1", [customer]);
    if (r.rows[0]) return r.rows[0].phone;
  }
  const p = normalizePhone(phone);
  if (p) { const r = await db.query("select phone from members where phone = $1", [p]); if (r.rows[0]) return r.rows[0].phone; }
  let mail = email;
  if (!mail && customer && stripe) { try { mail = (await stripe.customers.retrieve(customer)).email; } catch (_) {} }
  if (mail) {
    const r = await db.query("select phone from members where lower(email) = lower($1)", [mail]);
    if (r.rows.length === 1) return r.rows[0].phone;           // only when it is unambiguous
  }
  return null;
}


// Plan follows the subscription: cancelled/unpaid → free; an unmapped price leaves the plan alone and says so.
async function applySubscription(db, obj, { phone: known, deleted, stripe, via } = {}) {
  const phone = known || await findMember(db, { customer: obj.customer, phone: obj.metadata?.member_phone, stripe });
  if (!phone) return { status: "unmatched", detail: `subscription ${obj.id} for customer ${obj.customer} matched no member` };

  const status = deleted ? "canceled" : obj.status;
  const priceId = obj.items?.data?.[0]?.price?.id || null;
  let planKey = null;
  if (priceId) planKey = (await db.query("select plan_key from stripe_plans where price_id = $1", [priceId])).rows[0]?.plan_key || null;

  let plan = null, note = "";
  if (BAD_STATUSES.has(status)) plan = "free";
  else if (planKey) plan = planKey;
  else note = priceId ? ` (price ${priceId} is not mapped to a FileFirm plan yet)` : "";

  await db.query(
    `update members set stripe_customer_id = $2, stripe_subscription_id = $3, price_id = $4,
            subscription_status = $5, current_period_end = $6, cancel_at_period_end = $7,
            plan = case when plan_source = 'comp' and $9::boolean then plan else coalesce($8, plan) end,
            plan_source = case when plan_source = 'comp' and $8 is not null and $8 <> 'free' then 'stripe' else plan_source end
      where phone = $1`,
    [phone, obj.customer, obj.id, priceId, status, periodEnd(obj), !!obj.cancel_at_period_end, plan, BAD_STATUSES.has(status)]);
  return { status: "applied", member_phone: phone, detail: `${via === "checkout" ? "checkout: " : ""}status ${status}${plan ? ", plan " + plan : ""}${note}` };
}

// Returns { status: 'applied'|'unmatched'|'ignored', member_phone, detail }
async function applyEvent(db, event, { stripe } = {}) {
  const obj = event.data.object;

  if (event.type === "checkout.session.completed") {
    const phone = await findMember(db, { phone: obj.client_reference_id || obj.metadata?.member_phone, email: obj.customer_details?.email });
    if (!phone) return { status: "unmatched", detail: "checkout completed but no member matched client_reference_id / email" };
    await db.query(
      "update members set stripe_customer_id = coalesce($2, stripe_customer_id), stripe_subscription_id = coalesce($3, stripe_subscription_id) where phone = $1",
      [phone, obj.customer || null, obj.subscription || null]);
    // Switch the plan on right away instead of waiting for a separate subscription event that may not be subscribed to.
    if (stripe && obj.subscription && typeof stripe.subscriptions?.retrieve === "function") {
      try {
        const sub = await stripe.subscriptions.retrieve(obj.subscription);
        return applySubscription(db, sub, { phone, deleted: false, stripe, via: "checkout" });
      } catch (e) { return { status: "applied", member_phone: phone, detail: "linked Stripe customer (could not read the subscription yet: " + String(e.message).slice(0, 80) + ")" }; }
    }
    return { status: "applied", member_phone: phone, detail: "linked Stripe customer" };
  }

  if (event.type.startsWith("customer.subscription.")) {
    return applySubscription(db, obj, { deleted: event.type === "customer.subscription.deleted", stripe });
  }

  return { status: "ignored", detail: event.type };
}

// Idempotent entry point: the same event id is only ever applied once.
async function handleVerifiedEvent(db, event, opts) {
  const first = await db.query(
    "insert into stripe_events (event_id, type, status) values ($1, $2, 'ignored') on conflict (event_id) do nothing returning event_id",
    [event.id, event.type]);
  if (!first.rows.length) return { duplicate: true };
  let result;
  try { result = await applyEvent(db, event, opts); }
  catch (e) { result = { status: "error", detail: String(e.message).slice(0, 300) }; }
  await db.query("update stripe_events set status = $2, member_phone = $3, detail = $4 where event_id = $1",
    [event.id, result.status, result.member_phone || null, result.detail || null]);
  if (result.status === "error") throw new Error(result.detail);
  return result;
}

// Pulls real plans/prices from Stripe. Never overwrites the plan_key mapping you set.
async function listAllPrices(stripe) {
  const list = stripe.prices.list({ limit: 100, expand: ["data.product"] });
  if (typeof list.autoPagingEach === "function") { const out = []; await list.autoPagingEach((x) => { out.push(x); }); return out; }
  return (await list).data;
}

async function syncPlans(db, stripe) {
  const seen = await listAllPrices(stripe);
  for (const p of seen) {
    await db.query(
      `insert into stripe_plans (price_id, product_id, nickname, interval, amount_cents, currency, active, synced_at)
       values ($1,$2,$3,$4,$5,$6,$7, now())
       on conflict (price_id) do update set product_id = excluded.product_id, nickname = excluded.nickname,
         interval = excluded.interval, amount_cents = excluded.amount_cents, currency = excluded.currency,
         active = excluded.active, synced_at = now()`,
      [p.id, typeof p.product === "string" ? p.product : p.product?.id, p.nickname || p.product?.name || null,
       p.recurring?.interval || "one_time", p.unit_amount, p.currency, !!p.active]);
  }
  if (seen.length) await db.query("update stripe_plans set active = false where price_id <> all($1::text[])", [seen.map((p) => p.id)]);
  return seen.length;
}

module.exports = { handleVerifiedEvent, applyEvent, syncPlans };
