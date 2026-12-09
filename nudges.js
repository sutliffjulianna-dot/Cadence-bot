// One gentle text to someone who said YES to FileFirm but stopped answering the setup questions.
// Sent once, 24 hours to 7 days after their last message, between 10am and 6pm Eastern. Never to anyone who opted out.
const { etParts } = require("./reminders");

const HOUR = 3600000;
const DAY = 24 * HOUR;

function text(m) {
  const first = m.first_name ? m.first_name + ", " : "";
  const what = m.business_name ? `setting up ${m.business_name}` : "setting up your FileFirm profile";
  return `Hi ${first}it's Cadence from FileFirm. You were partway through ${what}. Your answers are saved. Text RESUME and I'll pick up where we left off, or STOP and I won't text again. 🤝`;
}

// Returns { sent, skipped }. Safe to run often: each member is marked as soon as the text goes out.
async function runNudges(supabase, { send, now = new Date(), force = false } = {}) {
  const out = { sent: 0, skipped: 0 };
  const { hour } = etParts(now);
  if (!force && (hour < 10 || hour >= 18)) return out;
  try {
    const { data: rows, error } = await supabase.from("members").select("phone,first_name,business_name,opted_out")
      .gte("onboarding_step", 1).lte("onboarding_step", 11).eq("sms_consent", true).is("signup_nudged_at", null)
      .gte("last_active", new Date(now.getTime() - 7 * DAY).toISOString()).lte("last_active", new Date(now.getTime() - DAY).toISOString()).limit(50);
    if (error) { console.error("[nudges] query failed:", error.message); return out; }
    for (const m of rows || []) {
      if (m.opted_out) { out.skipped++; continue; }
      try { await send(m.phone, text(m)); }
      catch (e) { console.error("[nudges] send failed:", e.message); out.skipped++; continue; }
      await supabase.from("members").update({ signup_nudged_at: now.toISOString() }).eq("phone", m.phone);
      out.sent++;
    }
  } catch (e) { console.error("[nudges] error:", e.message); }
  return out;
}

function startNudgeLoop(supabase, send, { everyMs = 15 * 60 * 1000 } = {}) {
  let running = false;
  const tick = async () => { if (running) return; running = true; try { await runNudges(supabase, { send }); } finally { running = false; } };
  const t = setInterval(tick, everyMs); if (t.unref) t.unref();
  return { stop: () => clearInterval(t), tick };
}

module.exports = { runNudges, startNudgeLoop, text };
