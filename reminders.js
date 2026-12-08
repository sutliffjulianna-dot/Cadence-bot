// Deadline reminders: 30, 7 and 1 day before, sent at 9am Eastern.
// Deadlines come from filed documents (after the member says YES) or are added by hand in the Back Office.
const MILESTONES = [1, 7, 30];
const TZ = "America/New_York";

function etParts(now = new Date()) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" });
  const p = Object.fromEntries(f.formatToParts(now).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}
const dayDiff = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000);
const nice = (iso) => new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const usd = (c) => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Which reminder is due now? Returns the milestone (30, 7 or 1) or null. A deadline created late
// (say, 3 days out) gets the 7-day reminder once, never the missed 30.
function milestoneFor(days, sent = {}) {
  if (days < 0) return null;
  const m = MILESTONES.find((x) => days <= x);
  if (!m || sent[m]) return null;
  return m;
}

function message(d, days) {
  const when = days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;
  let m = `Reminder: ${d.title} is due ${nice(d.due_date)} (${when}).`;
  if (d.amount_cents != null) m += ` Amount: ${usd(d.amount_cents)}.`;
  if (d.link) m += ` ${d.link}`;
  return m + " Reply DONE when it's handled and I'll stop reminding you.";
}

async function runReminders(supabase, { send, now = new Date(), force = false } = {}) {
  const { date, hour } = etParts(now);
  const out = { sent: 0, skipped: 0 };
  if (!force && hour !== 9) return out;
  const { data: rows, error } = await supabase.from("deadlines").select("*").eq("status", "open").gte("due_date", date).lte("due_date", addDays(date, 30));
  if (error) { console.error("[reminders] query failed:", error.message); return out; }
  for (const d of rows || []) {
    const days = dayDiff(date, d.due_date);
    const sent = d.reminders_sent || {};
    const m = milestoneFor(days, sent);
    if (!m) continue;
    const { data: mem } = await supabase.from("members").select("opted_out").eq("phone", d.member_phone).maybeSingle();
    if (mem && mem.opted_out) { out.skipped++; continue; }
    try {
      await send(d.member_phone, message(d, days));
    } catch (e) { console.error("[reminders] send failed:", e.message); out.skipped++; continue; }
    const next = { ...sent };
    for (const x of MILESTONES) if (x >= m) next[x] = true;
    await supabase.from("deadlines").update({ reminders_sent: next, last_reminded_at: now.toISOString() }).eq("id", d.id);
    out.sent++;
  }
  return out;
}
function addDays(iso, n) { return new Date(Date.parse(iso + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10); }

function startReminderLoop(supabase, send, { everyMs = 10 * 60 * 1000 } = {}) {
  let running = false;
  const tick = async () => {
    if (running) return; running = true;
    try { await runReminders(supabase, { send }); } catch (e) { console.error("[reminders] error:", e.message); } finally { running = false; }
  };
  const t = setInterval(tick, everyMs); if (t.unref) t.unref();
  return { stop: () => clearInterval(t), tick };
}

// Member replies to a document's "Reply YES" question.
async function confirmPending(supabase, phone) {
  const { data: pend } = await supabase.from("deadlines").select("*").eq("member_phone", phone).eq("status", "pending");
  if (!pend || !pend.length) return null;
  const done = [];
  for (const p of pend) {
    const { data: open } = await supabase.from("deadlines").select("id,due_date").eq("member_phone", phone).eq("status", "open").eq("title", p.title).limit(1);
    if (open && open.length) { // same item already tracked: adjust its date instead of duplicating
      await supabase.from("deadlines").update({ due_date: p.due_date, reminders_sent: {}, amount_cents: p.amount_cents }).eq("id", open[0].id);
      await supabase.from("deadlines").update({ status: "dismissed" }).eq("id", p.id);
      done.push({ ...p, adjusted: true });
    } else {
      await supabase.from("deadlines").update({ status: "open" }).eq("id", p.id);
      done.push(p);
    }
  }
  return done;
}
async function dismissPending(supabase, phone) {
  const { data: pend } = await supabase.from("deadlines").select("id").eq("member_phone", phone).eq("status", "pending");
  if (!pend || !pend.length) return null;
  await supabase.from("deadlines").update({ status: "dismissed" }).eq("member_phone", phone).eq("status", "pending");
  return pend.length;
}
// DONE stops reminders for the deadline we most recently reminded about (within 21 days).
async function markDone(supabase, phone, now = new Date()) {
  const since = new Date(now.getTime() - 21 * 86400000).toISOString();
  const { data } = await supabase.from("deadlines").select("*").eq("member_phone", phone).eq("status", "open").gte("last_reminded_at", since).order("last_reminded_at", { ascending: false }).limit(1);
  if (!data || !data.length) return null;
  await supabase.from("deadlines").update({ status: "done", completed_at: now.toISOString() }).eq("id", data[0].id);
  if (data[0].kind === "state") await require("./stateDeadlines").rollover(supabase, phone, data[0], now); // next year's annual report
  return data[0];
}

async function addPending(supabase, { phone, title, due_date, amount_cents, documentId, kind = "document" }) {
  const { error } = await supabase.from("deadlines").insert({ member_phone: phone, title, kind, due_date, amount_cents: amount_cents ?? null, source_document_id: documentId ?? null, status: "pending" });
  if (error && !/duplicate|unique/i.test(error.message)) console.error("[reminders] could not add deadline:", error.message);
  return !error;
}

module.exports = { milestoneFor, runReminders, startReminderLoop, confirmPending, dismissPending, markDone, addPending, etParts, message, dayDiff };
