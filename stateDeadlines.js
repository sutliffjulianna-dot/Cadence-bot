// Turns what a member told us (state, entity type, registration date, whether they filed) into the date of
// their next state annual report, and puts it on their deadline list so the reminder loop texts them.
//
// Principles: a wrong date is worse than no date. We only seed when the rule is unambiguous, we pick the
// EARLY side of any range (so a reminder is never late), and every seeded deadline links to the state guide
// where the member can confirm the date. Anything we cannot pin down (two-year cycles, ten-year cycles,
// missing registration date) is left unseeded and the member is told so.
const stateReports = require("./stateReports");

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const REPORTING_ENTITIES = new Set(["LLC", "S-Corp", "C-Corp"]);
const BASE = () => String(process.env.PUBLIC_URL || "https://getfilefirm.com").replace(/\/+$/, "");
const iso = (y, m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const nice = (d) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
const slugOf = (state) => String(state || "").toLowerCase().trim().replace(/\s+/g, "-");

// "April 1 (Annual Registration — $50 fee)" -> { type:"fixed", month:4, day:1, biennial:false, feeCents:5000 }
function parseRule(text) {
  const t = String(text || "").trim();
  const low = t.toLowerCase();
  if (!t) return { type: "unknown" };
  if (/^not required/.test(low)) return { type: "none" };
  if (/every 10 years/.test(low)) return { type: "unknown" };
  const biennial = /every 2 years/.test(low);
  const fee = low.match(/\$([\d,]+(?:\.\d+)?)\s+fee/);
  const feeCents = fee && !/\bmin\b|corps/.test(low) ? Math.round(parseFloat(fee[1].replace(/,/g, "")) * 100) : null;
  const fixed = low.match(new RegExp("^(" + MONTHS.join("|") + ")\\s+(\\d{1,2})\\b"));
  if (fixed) return { type: "fixed", month: MONTHS.indexOf(fixed[1]) + 1, day: Number(fixed[2]), biennial, feeCents };
  if (/anniversary/.test(low)) {
    if (/quarter/.test(low)) return { type: "unknown" };
    return { type: "anniversary", monthOnly: /anniversary month/.test(low), biennial, feeCents };
  }
  return { type: "unknown" };
}

// "March 2021", "Mar 15, 2021", "3/15/2021", "03/2021" -> { month, day|null }
function parseRegistration(text) {
  const t = String(text || "").trim().toLowerCase();
  if (!t) return null;
  let m = t.match(new RegExp("\\b(" + MONTHS.map((x) => x.slice(0, 3)).join("|") + ")[a-z]*\\.?\\s*(\\d{1,2})?(?:st|nd|rd|th)?,?\\s*(\\d{4})\\b"));
  if (m) { const d = m[2] ? Number(m[2]) : null; return { month: MONTHS.findIndex((x) => x.startsWith(m[1])) + 1, day: d >= 1 && d <= 31 ? d : null, year: Number(m[3]) }; }
  m = t.match(/\b(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})\b/);
  if (m && Number(m[1]) >= 1 && Number(m[1]) <= 12) return { month: Number(m[1]), day: Number(m[2]) >= 1 && Number(m[2]) <= 31 ? Number(m[2]) : null, year: Number(m[3]) };
  m = t.match(/\b(\d{1,2})[\/-](\d{4})\b/);
  if (m && Number(m[1]) >= 1 && Number(m[1]) <= 12) return { month: Number(m[1]), day: null, year: Number(m[2]) };
  return null; // a bare year or free text is not enough to place an anniversary
}

// Next due date on or after `today` (YYYY-MM-DD). If they already filed this calendar year, skip to next year.
function nextDate({ month, day }, today, filedThisYear) {
  const y = Number(today.slice(0, 4));
  const at = (yr) => iso(yr, month, Math.min(day, daysIn(yr, month)));
  let c = at(y);
  if (c < today) c = at(y + 1);
  if (filedThisYear && Number(c.slice(0, 4)) === y) c = at(y + 1);
  return c;
}

// -> { ok:true, title, due_date, amount_cents, link, note } | { ok:false, reason }
function planAnnualReport({ state, entityType, registrationDate, filedThisYear = false, today }) {
  if (!state) return { ok: false, reason: "no_state" };
  if (!REPORTING_ENTITIES.has(entityType)) return { ok: false, reason: "entity" };
  const text = stateReports[String(state).toLowerCase().trim()];
  const rule = parseRule(text);
  if (rule.type === "none") return { ok: false, reason: entityType === "LLC" ? "not_required" : "unknown_rule" };
  if (rule.type === "unknown") return { ok: false, reason: "unknown_rule" };
  if (rule.biennial) return { ok: false, reason: "two_year_cycle" };
  let md;
  if (rule.type === "fixed") md = { month: rule.month, day: rule.day };
  else {
    const reg = parseRegistration(registrationDate);
    if (!reg) return { ok: false, reason: "no_registration_date" };
    // "anniversary month" states differ on the day inside the month, so use the first: a reminder is never late.
    md = { month: reg.month, day: rule.monthOnly || !reg.day ? 1 : reg.day };
  }
  const due = nextDate(md, today, filedThisYear);
  return {
    ok: true,
    title: `${state} annual report`,
    due_date: due,
    amount_cents: entityType === "LLC" ? rule.feeCents : null,
    link: `${BASE()}/guides/${slugOf(state)}`,
    note: rule.type === "fixed" ? "Seeded from your state and business type. Confirm the date in the guide." : "Your state ties this to when you registered. We use the earliest day it could be due. Confirm in the guide.",
  };
}

// Put it on the member's list unless one with this title is already open. Never throws.
async function seedAnnualReport(supabase, phone, info, now = new Date()) {
  try {
    const today = now.toISOString().slice(0, 10);
    const plan = planAnnualReport({ ...info, today });
    if (!plan.ok) return plan;
    const { data: open } = await supabase.from("deadlines").select("id,due_date").eq("member_phone", phone).eq("title", plan.title).eq("status", "open").limit(1);
    if (open && open.length) return { ok: true, existed: true, ...plan, due_date: open[0].due_date };
    const { error } = await supabase.from("deadlines").insert({ member_phone: phone, title: plan.title, kind: "state", due_date: plan.due_date, amount_cents: plan.amount_cents, link: plan.link, note: plan.note, status: "open" });
    if (error && !/duplicate|unique/i.test(error.message)) { console.error("[deadlines] seed failed:", error.message); return { ok: false, reason: "db" }; }
    return plan;
  } catch (e) { console.error("[deadlines] seed error:", e.message); return { ok: false, reason: "db" }; }
}

// After DONE on a seeded state report: put next year's on the list.
async function rollover(supabase, phone, doneRow, now = new Date()) {
  try {
    if (!doneRow || doneRow.kind !== "state" || !/annual report$/.test(doneRow.title || "")) return null;
    const { data: m } = await supabase.from("members").select("state,entity_type,registration_date").eq("phone", phone).maybeSingle();
    if (!m) return null;
    const after = new Date(Date.parse(doneRow.due_date + "T12:00:00Z") + 86400000).toISOString().slice(0, 10);
    const today = after > now.toISOString().slice(0, 10) ? after : now.toISOString().slice(0, 10);
    const plan = planAnnualReport({ state: m.state, entityType: m.entity_type, registrationDate: m.registration_date, filedThisYear: false, today });
    if (!plan.ok || plan.due_date <= doneRow.due_date) return null;
    const { error } = await supabase.from("deadlines").insert({ member_phone: phone, title: plan.title, kind: "state", due_date: plan.due_date, amount_cents: plan.amount_cents, link: plan.link, note: plan.note, status: "open" });
    return error ? null : plan;
  } catch (e) { console.error("[deadlines] rollover error:", e.message); return null; }
}

// One line for the onboarding text.
function seededText(r) {
  if (r && r.ok) return `I've put it on your list for ${nice(r.due_date)}${r.amount_cents ? ` (fee about $${(r.amount_cents / 100).toLocaleString("en-US")})` : ""}, and I'll text you 30, 7 and 1 day before. Check the guide to confirm the exact date. 📅`;
  const why = r && r.reason;
  if (why === "not_required") return "Good news: your state doesn't require one for an LLC, so there's nothing to put on your list.";
  if (why === "two_year_cycle") return "Your state files on a two-year cycle, so I can't be sure of your date. Check the guide, then add it on your dashboard (text DASHBOARD) and I'll remind you.";
  if (why === "no_registration_date") return "Your date depends on when you registered, so check the guide, then add it on your dashboard (text DASHBOARD) and I'll remind you.";
  return "I can't pin down your exact date yet, so check the guide, then add it on your dashboard (text DASHBOARD) and I'll remind you.";
}

module.exports = { parseRule, parseRegistration, planAnnualReport, seedAnnualReport, rollover, seededText, nextDate };
