const express = require("express");
const twilio = require("twilio");
const docs = require("./docs");
const reminders = require("./reminders");
const links = require("./links");
const legal = require("./legal");
const memberApp = require("./member");
const billingLib = require("./billing");
const { createTwilioGuard } = require("./twilioGuard");
const supportLib = require("./support");
const path = require("path");
const { createClient } = require("@supabase/supabase-js");
const app = express();

// Shown once, at the start, so people know why they are about to be asked questions.
const INTRO_RUNDOWN = "Here's how this works: I'll ask about 8 quick questions (business name, state, type, when you registered, and where you stand on filings, taxes and an EIN) so I know which deadlines apply to you and when to remind you. About 3 minutes, and you can reply HELP any time.";

// ── Formation intake ────────────────────────────────────────────────────
// Someone who comes from /formation has NOT registered a business yet, so they skip the "when did you register"
// setup and answer six questions the team needs to file the company. Steps 20-25; step 26 means intake is done.
const FORM_FIRST = 20, FORM_LAST = 25;
const formationQ1 = (biz) => biz
  ? `Question 1 of 6: you told us "${biz}". Is that the exact name you want for the company? Reply YES, or send the name you'd like instead.`
  : `Question 1 of 6: what name do you want for the company? Example: Peach Street Studio LLC`;
function formationWelcome(first, state, entityType, biz) {
  return `FileFirm: Hi ${first}, thanks for your formation request. Nothing has been filed yet. I'll ask 6 quick questions so we can file your ${state} ${entityType || "LLC"} correctly. A person on the FileFirm team reviews your answers and texts you the total price and next steps before anything is filed.\n\n` +
    `Msg frequency: 2–8 msgs/month. Msg & data rates may apply. Reply STOP to opt out, HELP for help.\nTerms & Privacy: getfilefirm.com/terms | getfilefirm.com/privacy\n\n${formationQ1(biz)}`;
}


// ── Back Office (private admin area) ─────────────────────────────────────
// Mounted BEFORE the global body parsers: the Stripe webhook needs the raw body and the
// importer needs a larger JSON limit. Wrapped so a Back Office problem can never stop the SMS bot.
try {
  const { mountBackOffice, optionsFromEnv } = require("./backoffice");
  mountBackOffice(app, optionsFromEnv());
} catch (err) {
  console.error("[backoffice] failed to start (SMS bot is unaffected):", err.message);
}

app.use(express.urlencoded({ extended: false }));
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

// ── Supabase client ──────────────────────────────────────────────────────
const SUPABASE_URL = process.env.SUPABASE_URL || process.env.SUPABASE_Url || process.env.supabase_url;
// SUPABASE_SERVICE_ROLE_KEY is server-only (never put it in a web page). Once the database lockdown
// (supabase/manual/02_lockdown.sql) is applied the anon key can no longer read members, so the bot needs this.
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_anon_key || process.env.supabase_anon_key;

console.log("ENV CHECK — SUPABASE_URL:", SUPABASE_URL ? "✓ found" : "✗ MISSING");
console.log("ENV CHECK — Supabase key:", SUPABASE_KEY ? (process.env.SUPABASE_SERVICE_ROLE_KEY ? "✓ service role" : "✓ anon (switch to SUPABASE_SERVICE_ROLE_KEY before database lockdown)") : "✗ MISSING");
console.log("ENV CHECK — TWILIO_ACCOUNT_SID:", process.env.TWILIO_ACCOUNT_SID ? "✓ found" : "✗ MISSING");
console.log("ENV CHECK — All Railway env keys:", Object.keys(process.env).filter(k => !k.startsWith("npm")).join(", "));

if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.error("FATAL: Supabase environment variables not found. Check Railway variables.");
  console.error("Available env keys:", Object.keys(process.env).join(", "));
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);
// Paid access: pricing page, texted pay links, Stripe Checkout and the customer portal.
let billing = null, support = null;
if (process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_PHONE_NUMBER) {
  const tw = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
  const send = (to, body) => tw.messages.create({ body, from: process.env.TWILIO_PHONE_NUMBER, to });
  try {
    const secret = billingLib.deriveSecret();
    if (secret) {
      const stripeClient = process.env.STRIPE_SECRET_KEY ? require("stripe")(process.env.STRIPE_SECRET_KEY) : null;
      billing = billingLib.createBilling({ supabase, stripe: stripeClient, secret, sendSms: send });
      billingLib.mountBilling(app, billing, { secret, sendSms: send });
    } else console.warn("[billing] disabled: no signing secret available");
  } catch (err) { console.error("[billing] failed to start (SMS bot is unaffected):", err.message); }
  // Support inbox: SUPPORT_ALERT_PHONE is the owner's mobile number. Without it, questions are saved and shown in Back Office only.
  support = supportLib.createSupport({ supabase, send, alertPhone: process.env.SUPPORT_ALERT_PHONE });
  memberApp.mountMemberApp(app, supabase, send, billing, support, (st) => { try { const d = loadGuides().data; const k = Object.keys(d).find((x) => d[x].name && d[x].name.toLowerCase() === String(st).toLowerCase().trim()); return k ? d[k] : null; } catch (e) { return null; } });
}

// Filing photos and links is the paid part. If we cannot tell (database hiccup), let it through rather than block a paying member.
async function needsUpgrade(phone) {
  if (!billing) return false;
  try { return !(await billing.accessFor(phone)); } catch (err) { console.error("[billing] access check failed:", err.message); return false; }
}

// ── In-memory session cache (Supabase is the source of truth) ────────────
// A short second text, sent right after the business-name answer, explaining filing and privacy.
function queueExplainer(user, from) {
  if (user.data.explainerSent) return;
  user.data.explainerSent = true; // saved by the caller's saveUser
  setTimeout(async () => {
    try {
      await twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN).messages.create({
        body: `Quick note on what else FileFirm does 📸 You can text me a photo of any receipt, tax paper or piece of mail (up to 5 at a time). I read it, file it by date, and write a short summary. It's saved privately in your account, and you can see everything any time on your dashboard at getfilefirm.com/app/ (Records tab). Enter your phone number there and I'll text you a code. At tax time you can save your records to your phone or computer, or print a statement for your tax preparer. Photo filing is part of FileFirm ($29/mo); reminders are free.`,
        from: process.env.TWILIO_PHONE_NUMBER, to: from });
    } catch (err) { console.error("explainer send error:", err.message); }
  }, 4000);
}

// We cache the current conversation step in memory for speed,
// but all user data is written to and read from Supabase.
const sessionCache = {};

// ── Get or create user from Supabase ────────────────────────────────────
async function getUser(phone, firstBody = "") {
  // Always read from Supabase — do NOT use cache as source of truth for step.
  // Cache is wiped on every deploy; Supabase is the only persistent state.
  const { data, error } = await supabase
    .from("members")
    .select("*")
    .eq("phone", phone)
    .single();

  if (data) {
    const user = { phone, step: data.onboarding_step || 0, data: data.cadence_data || {} };
    sessionCache[phone] = user;
    return user;
  }

  // New user — create record in Supabase
  const newUser = { phone, step: 0, data: {} };
  // "HELLO smithcpa" (the Text HELLO button on a partner's or member's link) attributes the signup to that code.
  const refMatch = /^\s*hello[\s:,-]+([A-Za-z0-9_-]{3,40})\s*$/i.exec(String(firstBody || ""));
  const row = { phone, onboarding_step: 0, cadence_data: {}, plan: "free", signup_source: "text", created_at: new Date().toISOString() };
  if (refMatch) row.signup_ref_code = refMatch[1];
  let { error: newErr } = await supabase.from("members").insert(row);
  if (newErr && refMatch) { // never lose a signup over attribution
    console.error("[getUser] insert with referral code failed, retrying without it:", newErr.message);
    delete row.signup_ref_code;
    ({ error: newErr } = await supabase.from("members").insert(row));
  }

  sessionCache[phone] = newUser;
  return newUser;
}

// Records one row per inbound text so retention can be measured later. Never blocks or breaks the SMS flow.
function logActivity(phone, kind) {
  try {
    Promise.resolve(supabase.from("member_activity").insert({ phone, kind }))
      .then((r) => { if (r && r.error && !/member_activity/.test(r.error.message || "")) console.error("[activity]", r.error.message); })
      .catch(() => {});
  } catch (_) {}
}

// ── Save user to Supabase ────────────────────────────────────────────────
async function saveUser(user) {
  sessionCache[user.phone] = user;
  // Track when each step was last saved so correction rollback knows if reply is recent
  user.data.lastStepTime = Date.now();
  console.log(`[saveUser] phone=${user.phone} step=${user.step}`);

  const payload = {
    onboarding_step: user.step,
    cadence_data: user.data,
    first_name: user.data.name || null,
    business_name: user.data.businessName || null,
    state: user.data.state || null,
    entity_type: user.data.entityType || null,
    registration_date: user.data.registrationDate || null,
    email: user.data.email || null,
    last_active: new Date().toISOString(),
  };

  // Try UPDATE first
  const { data: updated, error: updateErr } = await supabase
    .from("members")
    .update(payload)
    .eq("phone", user.phone)
    .select("phone");

  if (updateErr) {
    console.error(`[saveUser] UPDATE FAILED phone=${user.phone}:`, updateErr.message);
    return;
  }

  // If no row was matched, INSERT instead
  if (!updated || updated.length === 0) {
    console.log(`[saveUser] No row found — inserting phone=${user.phone}`);
    const { error: insertErr } = await supabase.from("members").insert({
      phone: user.phone,
      ...payload,
      plan: "free",
      signup_source: "text",
      created_at: new Date().toISOString(),
    });
    if (insertErr) {
      console.error(`[saveUser] INSERT FAILED phone=${user.phone}:`, insertErr.message);
    } else {
      console.log(`[saveUser] INSERT OK phone=${user.phone} step=${user.step}`);
    }
  } else {
    console.log(`[saveUser] UPDATE OK phone=${user.phone} step=${user.step}`);
  }
}

// ── SMS reply helper ─────────────────────────────────────────────────────
function reply(res, message) {
  res.locals.lastReply = message; // remembered as the "last question" while setup is unfinished (see /sms)
  const twiml = new twilio.twiml.MessagingResponse();
  twiml.message(message);
  res.type("text/xml").send(twiml.toString());
}

// ── Send outbound SMS ────────────────────────────────────────────────────
async function sendSMS(to, message) {
  const client = twilio(
    process.env.TWILIO_ACCOUNT_SID,
    process.env.TWILIO_AUTH_TOKEN
  );
  return client.messages.create({
    body: message,
    from: process.env.TWILIO_PHONE_NUMBER,
    to: `+1${to}`
  });
}

// ── Tax savings estimate ─────────────────────────────────────────────────
function getTaxEstimate(revenueRange) {
  const estimates = {
    "1": { low: 500,   high: 1000  },
    "2": { low: 1000,  high: 1500  },
    "3": { low: 1500,  high: 2500  },
    "4": { low: 2500,  high: 6250  },
    "5": { low: 6250,  high: 12500 },
    "6": { low: 1500,  high: 4000  },
  };
  return estimates[revenueRange] || { low: 1000, high: 3000 };
}

// ── State annual report dates ────────────────────────────────────────────
const stateReports = require("./stateReports");
const stateDeadlines = require("./stateDeadlines");

function getStateReport(state) {
  const key = state.toLowerCase().trim();
  return stateReports[key] || "annually — I'll look up your exact date and send it to you";
}

// ════════════════════════════════════════════════════════════════════════
// WEB SIGNUP ENDPOINT
// ════════════════════════════════════════════════════════════════════════
app.post("/signup", async (req, res) => {
  try {
    const { firstName, phone, email, state, entityType, smsConsent, ref, utm, formation } = req.body;
    // Campaign tags from the link they came in on. Only three short, plain-text fields are kept.
    const utmClean = {};
    if (utm && typeof utm === "object") for (const k of ["source", "medium", "campaign"]) { const v = utm[k]; if (typeof v === "string" && /^[\w .+-]{1,60}$/.test(v.trim())) utmClean[k] = v.trim(); }
    // Referral code from getfilefirm.com/?ref=CODE. Stored as-is; the database matches it to an inviter.
    const refCode = typeof ref === "string" && /^[A-Za-z0-9_-]{3,40}$/.test(ref.trim()) ? ref.trim() : null;

    if (!firstName || !phone || !state) {
      return res.status(400).json({ error: "Missing required fields" });
    }

    const cleanPhone = phone.replace(/\D/g, "");
    const e164 = `+1${cleanPhone}`;

    // The /formation page: put the request in the support inbox so it texts the owner and shows in Back Office.
    const isFormation = !!(formation && typeof formation === "object");
    const bizReq = isFormation && typeof formation.business === "string" ? formation.business.replace(/[\r\n]+/g, " ").trim().slice(0, 120) : "";
    const formationNote = async () => {
      if (!isFormation || !support) return;
      const addons = Array.isArray(formation.addons) ? formation.addons.filter((x) => formationPricing.addons.some((a) => a.id === x)).join(", ") : "";
      try { await support.submit({ phone: e164, body: `FORMATION REQUEST (web form): ${String(state).slice(0, 40)}, ${String(entityType || "business").slice(0, 30)}${bizReq ? ", business name: " + bizReq : ""}${addons ? ", add-ons: " + addons : ""}. The bot is now asking them 6 intake questions; the answers will arrive here. Text them the price when ready.`, channel: "web" }); }
      catch (e) { console.error("[signup] formation request not saved:", e.message); }
    };

    // Check if user already exists
    const { data: existing } = await supabase
      .from("members")
      .select("phone,cadence_data")
      .eq("phone", e164)
      .single();

    if (existing && isFormation && (existing.cadence_data || {}).formation && (existing.cadence_data || {}).formationStatus !== "filed") {
      // They already asked for a formation. Don't restart their answers or alert the owner twice.
      if (smsConsent) await sendSMS(cleanPhone, `FileFirm: Hi ${firstName}, we already have your formation request. ${(existing.cadence_data || {}).formationStatus === "intake_done" ? "Your answers are with our team, who will text you the total price." : "Reply RESUME and I'll show you the next question."}`);
      return res.json({ success: true, existing: true });
    }

    if (existing && isFormation) {
      // Already a member, now asking us to form a company: start the intake instead of "you're already set up".
      const prior = existing.cadence_data || {};
      const data = { ...prior, name: prior.name || firstName, state, entityType: entityType || "LLC", formation: true, formationIntake: { requestedName: bizReq || null } };
      const upd = { onboarding_step: FORM_FIRST, cadence_data: data, state, entity_type: entityType || "LLC", last_active: new Date().toISOString() };
      if (smsConsent) Object.assign(upd, { sms_consent: true, sms_consent_date: new Date().toISOString(), sms_consent_method: "WEB_FORM" });
      const { error: updErr } = await supabase.from("members").update(upd).eq("phone", e164);
      if (updErr) console.error("[signup] formation update failed:", updErr.message);
      delete sessionCache[e164];
      await formationNote();
      if (smsConsent) await sendSMS(cleanPhone, formationWelcome(firstName, state, entityType, bizReq));
      return res.json({ success: true, existing: true });
    }

    if (existing) {
      // Already signed up — only re-send welcome if they consented to SMS
      if (smsConsent) {
        await sendSMS(cleanPhone,
          `Hey ${firstName}! It's Cadence — looks like you're already set up with FileFirm. Text STATUS to see where things stand, HELP if you need anything, or STOP to opt out. 🤝`
        );
      }
      return res.json({ success: true, existing: true });
    }

    // Create new member in Supabase
    const newMember = {
      phone: e164,
      first_name: firstName,
      email: email || null,
      state,
      entity_type: entityType || null,
      onboarding_step: isFormation ? FORM_FIRST : 2,
      cadence_data: isFormation
        ? { name: firstName, state, entityType: entityType || "LLC", email: email || null, formation: true, formationIntake: { requestedName: bizReq || null } }
        : { name: firstName, state, entityType: entityType || "business", email: email || null },
      plan: "free",
      signup_source: "web",
      created_at: new Date().toISOString(),
      last_active: new Date().toISOString(),
    };
    // Only sent when a referral code is present, so ordinary signups are unchanged. If the Back Office
    // migration has not been applied yet, retry without it: a signup must never be lost over a referral.
    if (refCode) newMember.signup_ref_code = refCode;
    if (Object.keys(utmClean).length) newMember.signup_utm = utmClean;
    if (smsConsent) Object.assign(newMember, { sms_consent: true, sms_consent_date: new Date().toISOString(), sms_consent_method: "WEB_FORM" });
    let { error: insertErr } = await supabase.from("members").insert(newMember);
    if (insertErr && (refCode || newMember.signup_utm)) {
      // The attribution columns may not exist yet; a signup must never be lost over them.
      console.error("[signup] insert with attribution failed, retrying without it:", insertErr.message);
      delete newMember.signup_ref_code; delete newMember.signup_utm;
      ({ error: insertErr } = await supabase.from("members").insert(newMember));
    }
    if (insertErr) console.error("[signup] insert failed:", insertErr.message);
    await formationNote();

    // Update session cache
    sessionCache[e164] = {
      phone: e164,
      step: isFormation ? FORM_FIRST : 2,
      data: isFormation
        ? { name: firstName, state, entityType: entityType || "LLC", formation: true, formationIntake: { requestedName: bizReq || null } }
        : { name: firstName, state, entityType: entityType || "business" }
    };

    // Send welcome text only if customer consented to SMS
    if (smsConsent && isFormation) {
      await sendSMS(cleanPhone, formationWelcome(firstName, state, entityType, bizReq));
    } else if (smsConsent) {
      const welcomeMsg =
        `Hey ${firstName}! I'm Cadence — your FileFirm business assistant. I'll text you before anything is due: taxes, state filings, deadlines. No surprises.\n\n` +
        `Msg frequency: 2–8 msgs/month. Msg & data rates may apply. Reply STOP to opt out, HELP for help.\n` +
        `Terms & Privacy: getfilefirm.com/terms | getfilefirm.com/privacy\n\n` +
        `I've got your ${state} ${entityType || "business"} profile started.\n\n` +
        `${INTRO_RUNDOWN}\n\nFirst question — what's the name of your business?`;

      await sendSMS(cleanPhone, welcomeMsg);
    }
    return res.json({ success: true });

  } catch (err) {
    console.error("Signup error:", err);
    return res.status(500).json({ error: "Failed to process signup" });
  }
});

// ════════════════════════════════════════════════════════════════════════
// RETIRED: the old token-in-URL admin endpoint. It compared ?token= to ADMIN_TOKEN, so if that
// variable was ever unset a request with no token matched (undefined !== undefined is false) and
// returned every member. Members now live behind the signed-in Back Office at /backoffice/.
// ════════════════════════════════════════════════════════════════════════
app.get("/admin/members", (req, res) => {
  res.status(410).json({ error: "Moved. Sign in at /backoffice/." });
});

// ════════════════════════════════════════════════════════════════════════
// SMS WEBHOOK — all incoming texts from users
// ════════════════════════════════════════════════════════════════════════
// Only Twilio may post here. Default "log" mode checks and logs; set TWILIO_SIGNATURE_MODE=enforce to block fakes.
const twilioGuard = createTwilioGuard({ authToken: process.env.TWILIO_AUTH_TOKEN, mode: process.env.TWILIO_SIGNATURE_MODE, base: process.env.PUBLIC_URL ? String(process.env.PUBLIC_URL).replace(/\/+$/, "") : "https://getfilefirm.com", urlOverride: process.env.TWILIO_WEBHOOK_URL || null });
console.log("ENV CHECK — Twilio signature mode:", require("./twilioGuard").modeFrom(process.env.TWILIO_SIGNATURE_MODE));

app.post("/sms", twilioGuard, async (req, res) => {
  const from = req.body.From;
  const body = (req.body.Body || "").trim();
  const input = body.toLowerCase();

  console.log(`[sms-in] from=${from} body="${body.substring(0,80)}"`);
  logActivity(from, "inbound");

  // While setup is unfinished, keep the last thing we asked so RESUME can repeat it. Best effort, never blocks a reply.
  res.on("finish", () => {
    try {
      const u = sessionCache[from];
      if (u && ((u.step >= 1 && u.step <= 11) || (u.step >= FORM_FIRST && u.step <= FORM_LAST)) && res.locals.lastReply && input !== "resume") {
        Promise.resolve(supabase.from("members").update({ last_prompt: String(res.locals.lastReply).slice(0, 1200) }).eq("phone", from))
          .then((r) => { if (r && r.error) console.error("[last_prompt] not saved:", r.error.message); }).catch(() => {});
      }
    } catch (e) { /* ignore */ }
  });

  // The owner answering a support question by text: "#12 your answer".
  if (support) {
    try { const relay = await support.relayFromAdmin(from, body); if (relay) return reply(res, relay.reply); }
    catch (err) { console.error("Support relay error:", err.message); }
  }


  // Handle MMS (photo) — receipt or mail capture
  const hasPhoto = req.body.NumMedia && parseInt(req.body.NumMedia) > 0;
  const photoUrl = hasPhoto ? req.body.MediaUrl0 : null;

  let user;
  try {
    user = await getUser(from, body);
  } catch (err) {
    console.error("Error getting user:", err);
    return reply(res, "Hey — something went sideways on my end. Give it a minute and try again. 🤝 — Cadence");
  }

  // ── Support: a question for the owner ────────────────────────────────
  if (support && !hasPhoto) {
    try {
      const fresh = user.data.awaitingSupport && Date.now() - Date.parse(user.data.awaitingSupport) < 30 * 60 * 1000;
      const photoPending = user.data.lastPhotoReceived && Date.now() - Date.parse(user.data.lastPhotoReceived) < 5 * 60 * 1000;
      if (supportLib.SUPPORT_WORDS.has(input)) {
        user.data.awaitingSupport = new Date().toISOString(); await saveUser(user);
        return reply(res, "Happy to help. Text me your question in your next message and I'll send it straight to Julianna, who answers personally, usually within one business day. Reply CANCEL to skip.");
      }
      if (fresh && input === "cancel") {
        user.data.awaitingSupport = null; await saveUser(user);
        return reply(res, "No problem. Text SUPPORT any time you want to ask a question. 🤝");
      }
      if (fresh && !supportLib.BOT_WORDS.has(input)) {
        user.data.awaitingSupport = null; await saveUser(user);
        await support.submit({ phone: from, body, channel: "sms" });
        return reply(res, "Got it. I sent that to Julianna. She'll text you back from this number, usually within one business day. 🤝");
      }
      if (fresh) { user.data.awaitingSupport = null; await saveUser(user); }   // they typed a normal command instead
      else if (user.step >= 12 && !photoPending && !supportLib.BOT_WORDS.has(input) && !links.extractUrls(body).length && await support.recentlyAnswered(from)) {
        await support.submit({ phone: from, body, channel: "sms" });   // a reply to the owner's answer
        res.type("text/xml").send("<Response></Response>");
        return;
      }
    } catch (err) {
      console.error("Support error:", err.message);
      if (err.safe) return reply(res, err.message);
    }
  }

  const step = user.step;
  console.log(`[sms-step] from=${from} step=${step} businessName="${user.data.businessName||''}" state="${user.data.state||''}"`);

  // ── Correction detection — roll back one step if user is correcting ──
  // Catches: "wait actually 2", "no wait", "sorry I meant 3", "nvm 1", etc.
  const correctionPhrases = [
    "actually", "wait", "no wait", "sorry", "correction", "nvm", "nevermind",
    "never mind", "oops", "my bad", "i meant", "i mean", "i meant to say",
    "i made a mistake", "made a mistake", "that was wrong", "wrong answer",
    "wrong number", "i messed up", "messed up", "i typed wrong", "typed wrong",
    "disregard", "ignore that", "ignore my last", "scratch that", "take that back",
    "strike that", "not that", "not what i meant", "that's not right",
    "thats not right", "that wasn't right", "that wasnt right",
    "hold on", "hold up", "wait no", "wait wait", "no no", "oh wait",
    "oh no", "ugh", "whoops", "woops", "my mistake", "mistake",
    "let me fix", "let me redo", "redo", "go back", "can i go back",
    "can we go back", "back up", "back one", "previous", "change my answer",
    "change that", "i want to change", "i'd like to change", "i need to change",
    "switch that", "switch my answer", "update that", "edit that",
  ];

  const isCorrection = correctionPhrases.some(phrase => input.includes(phrase));

  if (isCorrection && step > 1 && step < FORM_FIRST && user.data.lastStepTime) {
    const secondsSinceLast = (Date.now() - user.data.lastStepTime) / 1000;
    // Allow rollback if correction comes within 5 minutes
    if (secondsSinceLast < 300) {
      const prevStep = step - 1;
      console.log(`[correction] rolling back from step ${step} to step ${prevStep}`);
      user.step = prevStep;
      // Clear einExplained flag if rolling back past step 8
      if (prevStep <= 8) delete user.data.einExplained;
      await saveUser(user);
      return reply(res,
        `No worries — let's back up. What did you mean to say?`
      );
    }
  }

  // ── Paywall: filing is part of FileFirm; reminders and setup stay free ──
  if (hasPhoto && await needsUpgrade(from)) {
    return reply(res, "Filing photos is part of FileFirm. " + billing.payText(from, "filefirm", await billing.planPrices()) + "\n\nOnce you're in, send the photo again and I'll file it.");
  }

  // ── Photo received — store it privately, read it, file it ───────────
  if (hasPhoto) {
    const count = Math.min(parseInt(req.body.NumMedia, 10) || 1, 5);
    const media = [];
    for (let i = 0; i < count; i++) media.push({ url: req.body["MediaUrl" + i], type: (req.body["MediaContentType" + i] || "image/jpeg").toLowerCase() });
    const creds = { sid: process.env.TWILIO_ACCOUNT_SID, token: process.env.TWILIO_AUTH_TOKEN };
    const askCategory = "\n\nIs this a receipt or a piece of mail?\n\n1️⃣ Receipt\n2️⃣ Mail or government document\n3️⃣ Something else";

    // During setup, YES/NO and 1/2/3 would be taken as setup answers, so those questions are held until the wrap-up.
    const midSetup = step < 12 || (step >= FORM_FIRST && step <= FORM_LAST);
    const finish = async () => {
      const r = await docs.fileIncoming({ supabase, phone: from, media, creds });
      if (r.needsCategory && !midSetup) { user.data.lastPhotoReceived = new Date().toISOString(); await saveUser(user); }
      if (!r.saved) return "I couldn't save that photo. Please try sending it again in a minute.";
      let msg = r.filed.join("\n");
      if (midSetup) msg = msg.split(" Reply YES and I'll remind you before it's due, or NO to skip.").join(" I'll ask about a reminder once your setup is done.");
      if (r.needsCategory) msg += (msg ? "\n\n" : "") + (r.filed.length ? "One more I couldn't read clearly." : "Got it. I saved that.") + (midSetup ? " I'll ask what it is once your setup is done." : askCategory);
      if (r.failed) msg += `\n\n${r.failed} photo${r.failed > 1 ? "s" : ""} couldn't be saved, so please send ${r.failed > 1 ? "them" : "it"} again.`;
      // The first time something is filed, say where it lives. After that the confirmation stays short.
      // "First" is judged from the documents table itself, so nothing about the member is rewritten from here.
      if (r.filed.length) {
        let first = false;
        try {
          const { count } = await supabase.from("documents").select("id", { count: "exact", head: true }).eq("member_phone", from).eq("status", "filed");
          first = typeof count === "number" && count <= r.filed.length;
        } catch (e) { /* the tip is a nicety; never lose the confirmation over it */ }
        if (first) msg += "\n\nSaved privately in your account. Find it any time under Records on your dashboard: getfilefirm.com/app/ (text DASHBOARD for the link).";
      }
      return msg;
    };

    if (docs.aiEnabled()) {
      // Reading takes longer than Twilio will wait for a reply, so answer now and text the result when it is filed.
      reply(res, media.length > 1 ? "Got your photos. I'm reading and filing them now. 📎" : "Got it. I'm reading and filing it now. 📎");
      setImmediate(async () => {
        try {
          const msg = await finish();
          await twilio(creds.sid, creds.token).messages.create({ body: msg, from: process.env.TWILIO_PHONE_NUMBER, to: from });
        } catch (err) { console.error("Photo filing error:", err.message); }
      });
      return;
    }
    try {
      return reply(res, await finish().then((m) => m.replace(/^Got it\. I saved that\./, "Got it. I've filed that photo. 📎")));
    } catch (err) {
      console.error("Photo save error:", err);
      return reply(res, "Got your photo. I'm having a little trouble filing it right now. Try again in a minute.");
    }
  }

  // ── A link texted in — open it safely, read it, file it ─────────────
  if (!hasPhoto && step >= 12) {
    const urls = links.extractUrls(body);
    if (urls.length && await needsUpgrade(from)) {
      return reply(res, "Filing links is part of FileFirm. " + billing.payText(from, "filefirm", await billing.planPrices()) + "\n\nOnce you're in, send the link again and I'll file it.");
    }
    if (urls.length) {
      reply(res, urls.length > 1 ? "Got your links. I'm opening them now. 🔗" : "Got it. I'm opening that link now. 🔗");
      setImmediate(async () => {
        try {
          const r = await links.fileLinks({ supabase, phone: from, urls });
          const msg = r.filed.concat(r.notes).join("\n\n") || "I couldn't open that link.";
          await twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN).messages.create({ body: msg, from: process.env.TWILIO_PHONE_NUMBER, to: from });
        } catch (err) { console.error("Link filing error:", err.message); }
      });
      return;
    }
  }

  // ── Photo context — categorize what was just received ────────────────
  if (user.data.lastPhotoReceived && step > 11) {
    const timeSincePhoto = Date.now() - new Date(user.data.lastPhotoReceived).getTime();
    if (timeSincePhoto < 300000) { // Within 5 minutes
      let category = "other";
      if (input === "1" || input.includes("receipt")) category = "receipt";
      else if (input === "2" || input.includes("mail") || input.includes("government")) category = "mail";

      try {
        await supabase.from("documents")
          .update({ category, status: "filed" })
          .eq("member_phone", from)
          .eq("status", "received");

        user.data.lastPhotoReceived = null;
        await saveUser(user);

        const confirmMsg = category === "receipt"
          ? `Filed as a receipt. ✓ It's saved privately under Records on your dashboard: getfilefirm.com/app/. Text me another anytime.`
          : category === "mail"
          ? `Filed as mail. ✓ It's saved privately under Records on your dashboard: getfilefirm.com/app/. If there's a deadline or action needed, I'll let you know.`
          : `Filed. ✓ It's saved privately under Records on your dashboard: getfilefirm.com/app/.`;

        return reply(res, confirmMsg);
      } catch (err) {
        console.error("Category update error:", err);
      }
    }
  }

  // ── Deadline replies (YES / NO / DONE) once onboarding is finished ──
  if (step >= 12 && ["yes","y","no","n","done"].includes(input)) {
    try {
      const nice = (iso) => new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
      if (input === "yes" || input === "y") {
        const got = await reminders.confirmPending(supabase, from);
        if (got) {
          const list = got.map((d) => `${d.title} (${nice(d.due_date)})`).join("; ");
          return reply(res, got[0].adjusted ? `Updated. ✓ I moved the date: ${list}. I'll remind you 30, 7 and 1 day before.` : `Done. ✓ I'll remind you 30, 7 and 1 day before: ${list}.`);
        }
      } else if (input === "no" || input === "n") {
        const n = await reminders.dismissPending(supabase, from);
        if (n) return reply(res, "No problem, I won't track that one. It's still filed in your documents.");
      } else {
        const d = await reminders.markDone(supabase, from);
        if (d) return reply(res, `✓ Marked done: ${d.title}. I won't remind you about it again. Nice work.`);
      }
    } catch (err) { console.error("Deadline reply error:", err.message); }
  }

  // ── Global keywords (work at any step) ──────────────────────────────
  if (input === "stop") {
    await supabase.from("members").update({ opted_out: true }).eq("phone", from);
    logActivity(from, "opt_out");
    return reply(res, "You've been unsubscribed from Cadence / FileFirm messages. Reply START anytime to come back — no hard feelings. 🤝");
  }

  if (input === "start" || input === "unstop") {
    await supabase.from("members").update({ opted_out: false }).eq("phone", from);
    logActivity(from, "opt_in");
    return reply(res, `Welcome back! It's Cadence — good to hear from you. Reply MENU to see what I can do, or STATUS to check where your business stands. 🤝`);
  }

  if (input === "resume") {
    if ((user.step >= 1 && user.step <= 11) || (user.step >= FORM_FIRST && user.step <= FORM_LAST)) {
      let prompt = null;
      try { const { data: m } = await supabase.from("members").select("last_prompt").eq("phone", from).maybeSingle(); prompt = m && m.last_prompt; } catch (e) { /* column may not exist yet */ }
      return reply(res, prompt ? `Welcome back. Here's where we were:\n\n${prompt}` : "Welcome back. Answer my last question and we'll keep going, or text SUPPORT and we'll help you.");
    }
    return reply(res, "You're all set up. Text MENU to see what I can do, or STATUS for your snapshot. 🤝");
  }

  if (billing && ["upgrade", "subscribe", "billing", "pricing"].includes(input)) {
    if (!(await needsUpgrade(from))) return reply(res, "You're all set. Your FileFirm plan is active. Manage or cancel any time from your dashboard: https://getfilefirm.com/app/");
    return reply(res, billing.payText(from, "filefirm", await billing.planPrices()) + "\n\nSee everything at getfilefirm.com/pricing");
  }

  if (input === "dashboard" || input === "login") {
    return reply(res, "Your FileFirm dashboard: https://getfilefirm.com/app/ . Enter this phone number and I'll text you a one-time code. You'll see your deadlines, every photo and document you've filed (under Records), and your tax payments, and you can save or print your records.");
  }

  // Twilio answers the word HELP itself (carrier rules), so MENU is how people reach this list.
  if (input === "help" || input === "menu") {
    return reply(res,
      `Hey, it's Cadence! Here's what you can do:\n\nSTATUS — your business snapshot\nTAXES — estimated tax info\nFILING — state filing help\nSend a photo or link — I'll read and file it (FileFirm plan, text UPGRADE)\nDASHBOARD — see your deadlines and everything you've filed\nSUPPORT — ask Julianna a question\nSTOP — opt out anytime\n\nQuestions? Just text me, or email hello@getfilefirm.com. getfilefirm.com`
    );
  }

  if (input === "status" && user.data.formation && user.data.formationStatus !== "filed") {
    const fi = user.data.formationIntake || {};
    const left = user.step >= FORM_FIRST && user.step <= FORM_LAST ? `I'm still asking you a few questions about the company (${user.step - FORM_FIRST} of 6 answered). Reply RESUME to see the next one.` : "Your answers are with the FileFirm team. They'll check the name and text you the total price and what we need next.";
    return reply(res, `Here's where your formation stands, ${user.data.name || "friend"}:\n\n🏢 ${fi.name || fi.requestedName || "Name not chosen yet"}\n📍 ${user.data.state || "State not set"} · ${user.data.entityType || "LLC"}\n📄 Nothing has been filed yet.\n\n${left}\n\nQuestions? Text SUPPORT. — FileFirm`);
  }

  if (input === "status") {
    const reportInfo = user.data.state ? getStateReport(user.data.state) : "unknown";
    return reply(res,
      `Here's your snapshot, ${user.data.name || "friend"}:\n\n🏢 ${user.data.businessName || "Business"}\n📍 ${user.data.state || "State not set"} · ${user.data.entityType || "Entity not set"}\n📅 Annual report: ${reportInfo}\n💰 Tax savings: I'm tracking this\n\nNothing urgent on my end right now. I'll reach out when something comes up.\n\nSee your deadlines and filed documents any time: getfilefirm.com/app/ — Cadence 🤝`
    );
  }

  if (input === "done" || input === "filed") {
    return reply(res,
      `✓ Got it — marked as handled. You won't hear from me on this until next time it's due. Nice work, ${user.data.name || "friend"}. 🤝`
    );
  }

  // ── ONBOARDING STEPS ─────────────────────────────────────────────────

  // ── FORMATION INTAKE (steps 20-25): nothing is registered yet; collect what the team needs to file ──
  if (step >= FORM_FIRST && step <= FORM_LAST) {
    const fi = user.data.formationIntake || (user.data.formationIntake = {});
    const clip = (t, n = 200) => String(t || "").replace(/\s+/g, " ").trim().slice(0, n);
    const st = user.data.state || "your state", ent = user.data.entityType || "LLC";

    if (step === 20) {
      if ((input === "yes" || input === "y") && fi.requestedName) fi.name = fi.requestedName;
      else if (input === "yes" || input === "y" || input === "no" || input === "n" || !clip(body)) return reply(res, "Please send the exact name you want for the company. Example: Peach Street Studio LLC");
      else fi.name = clip(body, 120);
      user.step = 21; await saveUser(user);
      return reply(res, `Got it: ${fi.name}. We'll check it's available in ${st} before filing.\n\nQuestion 2 of 6: send a backup name in case that one is taken, or reply SKIP.`);
    }
    if (step === 21) {
      fi.altName = input === "skip" ? "none" : clip(body, 120);
      user.step = 22; await saveUser(user);
      return reply(res, `Question 3 of 6: who owns the company? Send each owner's full name and the percent they own. Example: Julianna Sutliff 100%`);
    }
    if (step === 22) {
      fi.owners = clip(body, 300);
      user.step = 23; await saveUser(user);
      return reply(res, `Question 4 of 6: who runs the company day to day?\n\n1️⃣ The owners run it\n2️⃣ A manager I choose runs it\n3️⃣ I'm not sure, recommend one`);
    }
    if (step === 23) {
      fi.management = { "1": "Owners run it (member-managed)", "2": "A manager runs it (manager-managed)", "3": "Not sure, team to recommend" }[input] || clip(body);
      user.step = 24; await saveUser(user);
      return reply(res, `Question 5 of 6: every ${ent} in ${st} needs a registered agent, a person or service with a ${st} street address who receives legal mail for the company.\n\n1️⃣ I'll be my own (I have a ${st} street address)\n2️⃣ I need help with one\n3️⃣ I'm not sure what that is`);
    }
    if (step === 24) {
      fi.agent = { "1": "Will be their own registered agent", "2": "Needs help with a registered agent", "3": "Not sure what a registered agent is" }[input] || clip(body);
      user.step = 25; await saveUser(user);
      return reply(res, `Question 6 of 6, the last one: in one sentence, what will the company do? Example: Residential photography and photo editing.`);
    }
    // step 25: what the company does, then hand it to the team
    fi.purpose = clip(body, 240);
    user.data.businessName = fi.name;
    user.data.formationStatus = "intake_done";
    user.step = 26;
    await saveUser(user);
    if (support) {
      try { await support.submit({ phone: from, body: `FORMATION INTAKE DONE: ${user.data.name || "member"}, ${st} ${ent}. Name: ${fi.name}; backup: ${fi.altName}; owners: ${fi.owners}; run by: ${fi.management}; registered agent: ${fi.agent}; does: ${fi.purpose}. Next: check the name is available, then text them the total.`, channel: "sms" }); }
      catch (e) { console.error("[formation] intake summary not saved:", e.message); }
    }
    return reply(res,
      `Thank you, ${user.data.name || "friend"}. Here's what I have:\n\n🏢 ${fi.name}\n📍 ${st} ${ent}\n👤 ${fi.owners}\n🧾 ${fi.agent}\n\nNothing is filed yet. A person on the FileFirm team will check that the name is available in ${st} and text you the total price and exactly what we need next.\n\nPlease don't text a Social Security number or bank details. If we need them for your EIN, we'll tell you how to send them safely.\n\nOnce your company is filed, I'll set up your annual report and tax reminders. Reply here any time with a question. — FileFirm`
    );
  }

  // STEP 0: Cold text — compliant intro + wait for YES before enrolling
  if (step === 0) {
    // If they replied YES (or Y), record consent and enroll
    if (input === "yes" || input === "y") {
      user.step = 1;
      user.smsConsent = true;
      user.smsConsentDate = new Date().toISOString();
      user.smsConsentMethod = "VIA_TEXT";
      await saveUser(user);
      // Also record consent in Supabase members table if record exists
      await supabase.from("members").update({
        sms_consent: true,
        sms_consent_date: new Date().toISOString(),
        sms_consent_method: "VIA_TEXT"
      }).eq("phone", from);
      return reply(res,
        `Hey! I'm Cadence, your FileFirm business assistant. I'll keep track of your deadlines and reach out before anything is due — taxes, state filings, all of it.\n\nMsg frequency: 2–8 msgs/month. Msg & data rates may apply. Reply STOP to opt out, HELP for help.\nTerms & Privacy: getfilefirm.com/terms | getfilefirm.com/privacy\n\n${INTRO_RUNDOWN}\n\nFirst — what's your first name?`
      );
    }
    // Otherwise send the compliant intro and hold at step 0
    await saveUser(user);
    return reply(res,
      `Hey! I'm Cadence — a business assistant from FileFirm. I track your deadlines and text you before anything is due: taxes, state filings, annual reports.\n\nMsg frequency: 2–8 msgs/month. Msg & data rates may apply.\nReply STOP to opt out. Reply HELP for help.\nTerms & Privacy: getfilefirm.com/terms | getfilefirm.com/privacy\n\nReply YES to get started and I'll ask a few quick questions to set up your deadlines, or STOP if you're not interested.`
    );
  }

  // STEP 1: Name
  if (step === 1) {
    user.data.name = body;
    user.step = 2;
    await saveUser(user);
    return reply(res, `Nice to meet you, ${user.data.name}! 🤝 What's the name of your business?`);
  }

  // STEP 2: Business name
  // If this is a web signup and we don't have businessName yet, ask for it
  if (step === 2 && !user.data.businessName) {
    // First text after web signup — they haven't answered the business name question yet
    // The welcome text already asked "What's the name of your business?" so capture this reply
    user.data.businessName = body;
    user.step = 3;

    if (user.data.state && user.data.entityType) {
      // Web signup already gave us state + entity — skip straight to registration date
      user.step = 5;
      queueExplainer(user, from);
      await saveUser(user);
      console.log(`[step2→5] ${from} business: ${body}`);
      return reply(res,
        `Got it — ${body} is in the books. 📋\n\nWhen did you register your business? Approximate month and year works.\n\n(Example: March 2021)\n\nHaven't registered yet? Just reply NOT YET.`
      );
    }

    queueExplainer(user, from);
    await saveUser(user);
    console.log(`[step2→3] ${from} business: ${body}`);
    return reply(res, `Got it — ${body}. What state is it registered in?`);
  }

  if (step === 2 && user.data.businessName) {
    // Edge case: already have businessName but still at step 2 — advance
    user.step = user.data.state && user.data.entityType ? 5 : 3;
    await saveUser(user);
    console.log(`[step2-reask] ${from} already had businessName, advancing to step ${user.step}`);
    if (user.step === 5) {
      return reply(res,
        `When did you register ${user.data.businessName}? Approximate month and year is fine.\n\n(Example: March 2021)\n\nIf you haven't registered yet, reply NOT YET.`
      );
    }
    return reply(res, `What state is ${user.data.businessName} registered in?`);
  }

  // STEP 3: State
  if (step === 3) {
    user.data.state = body;
    user.step = 4;
    await saveUser(user);
    return reply(res,
      `What type of business is it? Reply with a number:\n\n1️⃣ LLC\n2️⃣ Sole Proprietor\n3️⃣ S-Corp\n4️⃣ C-Corp\n5️⃣ Partnership\n6️⃣ Not registered yet\n7️⃣ Not sure`
    );
  }

  // STEP 4: Entity type
  if (step === 4) {
    const types = { "1":"LLC","2":"Sole Proprietor","3":"S-Corp","4":"C-Corp","5":"Partnership","6":"Not registered yet","7":"Not sure" };
    user.data.entityType = types[input] || body;

    // If not registered or not sure, skip the registration date question
    if (input === "6" || input === "7" || user.data.entityType === "Not registered yet" || user.data.entityType === "Not sure") {
      user.data.registrationDate = null;
      user.step = 6;
      await saveUser(user);
      return reply(res,
        `Totally fine — you can still get everything set up as you go. I'll be right here when you're ready.\n\nOne question for now: have you filed your ${user.data.state} annual report this year?\n\n1️⃣ Yes, I filed it\n2️⃣ No, not yet\n3️⃣ I don't know what that is\n4️⃣ How do I know if I need to file one?`
      );
    }

    user.step = 5;
    await saveUser(user);
    return reply(res,
      `When did you register ${user.data.businessName}? Approximate month and year is fine.\n\n(Example: March 2021)`
    );
  }

  // STEP 5: Registration date (anniversary gift data!)
  if (step === 5) {
    user.data.registrationDate = body;
    user.step = 6;

    // Parse and save anniversary date to Supabase
    if (body.toLowerCase() !== "not yet") {
      await supabase.from("members")
        .update({ registration_date: body })
        .eq("phone", from);
    }

    await saveUser(user);
    return reply(res,
      `Have you filed your ${user.data.state} annual report this year?\n\n1️⃣ Yes, I filed it\n2️⃣ No, not yet\n3️⃣ I don't know what that is\n4️⃣ How do I know if I need to file one?`
    );
  }

  // STEP 6: Annual report
  if (step === 6) {

    user.data.annualReport = input;
    user.step = 7;
    await saveUser(user);

    if (input === "4" || input.includes("how do i know") || input.includes("do i need")) {
      const reportInfo = getStateReport(user.data.state);
      user.data.annualReport = "needs_info";
      user.step = 6; // keep them on step 6 for the follow-up
      await saveUser(user);
      return reply(res,
        `Great question! Here's the short version:\n\nMost ${user.data.state} businesses (LLCs, corporations, etc.) must file an annual report with the state each year. It's a simple check-in that keeps your business in good standing — confirming your address, registered agent, and ownership info are current.\n\nFor your ${user.data.entityType} in ${user.data.state}: ${reportInfo}\n\nSkipping it can mean late fees or your business being administratively dissolved by the state — which is a bigger headache than it sounds.\n\nNow that you know — have you filed your ${user.data.state} annual report this year?\n\n1️⃣ Yes, I filed it\n2️⃣ No, not yet\n3️⃣ I'm not sure`
      );
    }

    // Put the next annual report on their list (unless we can't be sure of the date) and tell them honestly.
    const seeded = await stateDeadlines.seedAnnualReport(supabase, from, { state: user.data.state, entityType: user.data.entityType, registrationDate: user.data.registrationDate, filedThisYear: input === "1" || input.includes("yes") });
    const seededLine = stateDeadlines.seededText(seeded);

    if (input === "3" || input.includes("don't know") || input.includes("not sure")) {
      const reportInfo = getStateReport(user.data.state);
      const alreadyExplained = user.data.annualReport === "needs_info";
      return reply(res,
        alreadyExplained
          ? `Totally understandable — it can be hard to track. I'll flag it as something to look into.\n\nFor your ${user.data.entityType} in ${user.data.state}: ${reportInfo}\n\n${seededLine}\n\nHave you made any estimated tax payments to the IRS this year?\n\n1️⃣ Yes\n2️⃣ No\n3️⃣ I didn't know I had to`
          : `No worries — most people don't know about this.\n\nIn ${user.data.state}, your ${user.data.entityType} needs to file ${reportInfo}.\n\nIt's how the state knows your business is still active. Missing it can mean fines or losing your business status.\n\nHave you made any estimated tax payments to the IRS this year?\n\n1️⃣ Yes\n2️⃣ No\n3️⃣ I didn't know I had to`
      );
    }

    if (input === "2" || input.includes("no") || input.includes("not yet")) {
      const reportInfo = getStateReport(user.data.state);
      const stateSlug = (user.data.state || "").toLowerCase().replace(/\s+/g, "-");
      user.data.annualReportStatus = "not_filed";
      user.step = 7;
      await saveUser(user);
      return reply(res,
        `Got it — I've made a note. Annual reports are important — skipping them can mean fines or losing your business's good standing with the state.\n\nHere's your ${user.data.state} filing guide:\ngetfilefirm.com/guides/${stateSlug}\n\n${seededLine}\n\nHave you made any estimated tax payments to the IRS this year?\n\n1️⃣ Yes\n2️⃣ No\n3️⃣ I didn't know I had to`
      );
    }

    // "Yes filed it" — warm acknowledgment, move on
    return reply(res,
      `Love to hear it — you're ahead of most. ✓${seeded && seeded.ok ? "\n\nNext year's is on your list for " + new Date(seeded.due_date + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }) + "." : ""}\n\nNext question: have you made any estimated tax payments to the IRS this year?\n\n1️⃣ Yes\n2️⃣ No\n3️⃣ I didn't know I had to`
    );
  }

  // STEP 7: Estimated taxes
  if (step === 7) {
    user.data.estimatedTaxes = input;
    user.step = 8;
    await saveUser(user);

    if (input === "3" || input.includes("didn't know")) {
      return reply(res,
        `That's honestly really common — nobody teaches this stuff.\n\nShort version: when you own a business, the IRS expects you to pay taxes 4× a year instead of once. They're called estimated tax payments. Missing them can mean penalties at the end of the year.\n\nDon't stress — that's exactly why I'm here. I'll keep you on track.\n\nDo you have an EIN (Employer Identification Number) for your business?\n\n1️⃣ Yes, I have one\n2️⃣ No\n3️⃣ What's that?`
      );
    }

    return reply(res,
      `Good to know. Do you have an EIN (Employer Identification Number) for your business?\n\n1️⃣ Yes, I have one\n2️⃣ Not yet\n3️⃣ What's an EIN?`
    );
  }

  // STEP 8: EIN
  if (step === 8) {
    // Sub-step: user already saw the EIN explanation, now answering the reminder question
    if (user.data.einExplained) {
      delete user.data.einExplained;

      if (input === "3" || input.includes("have one") || input.includes("actually")) {
        // They have an EIN — mark it and move to revenue
        user.data.hasEIN = "1";
        user.step = 9;
        await saveUser(user);
        return reply(res,
          `Perfect — you're all set there.\n\nRoughly how much does ${user.data.businessName || "your business"} bring in per month on average?\n\n1️⃣ Under $2,000\n2️⃣ $2,000 – $5,000\n3️⃣ $5,000 – $10,000\n4️⃣ $10,000 – $25,000\n5️⃣ Over $25,000\n6️⃣ It varies`
        );
      }

      // "1" = remind me, "2" = I'll do it now — either way, no EIN yet, move to revenue
      user.data.hasEIN = "3"; // didn't have one yet
      user.step = 9;
      await saveUser(user);

      const reminderNote = input === "1"
        ? `Got it — I'll remind you to grab your EIN this week. It's free and takes about 5 minutes at IRS.gov.\n\n`
        : `Nice — head to IRS.gov when you're ready, it only takes about 5 minutes.\n\n`;

      return reply(res,
        `${reminderNote}For now — roughly how much does ${user.data.businessName || "your business"} bring in per month?\n\n1️⃣ Under $2,000\n2️⃣ $2,000 – $5,000\n3️⃣ $5,000 – $10,000\n4️⃣ $10,000 – $25,000\n5️⃣ Over $25,000\n6️⃣ It varies`
      );
    }

    // First time at step 8 — user is answering the EIN question (do you have one?)
    user.data.hasEIN = input;

    if (input === "3" || input.includes("what")) {
      // They want to know what an EIN is — explain and ask the reminder sub-question
      // Stay at step 8 but flag that the next reply is for the sub-question
      user.data.einExplained = true;
      await saveUser(user);
      return reply(res,
        `Think of it as a Social Security number for your business — the IRS uses it to identify you. You need one to open a business bank account, file taxes, and hire anyone.\n\nGood news: it's free and takes about 5 minutes at IRS.gov.\n\nWant me to send you a reminder to grab that this week?\n\n1️⃣ Yes, remind me\n2️⃣ I'll do it right now\n3️⃣ Wait — I think I actually have one`
      );
    }

    user.step = 9;
    await saveUser(user);

    if (input === "2" || input.includes("no")) {
      return reply(res,
        `I'd put that on your list for this week — free, 5 minutes at IRS.gov. I'll remind you.\n\nFor now — roughly how much does ${user.data.businessName || "your business"} bring in per month?\n\n1️⃣ Under $2,000\n2️⃣ $2,000 – $5,000\n3️⃣ $5,000 – $10,000\n4️⃣ $10,000 – $25,000\n5️⃣ Over $25,000\n6️⃣ It varies`
      );
    }

    return reply(res,
      `Got it. Roughly how much does ${user.data.businessName || "your business"} bring in per month on average?\n\n1️⃣ Under $2,000\n2️⃣ $2,000 – $5,000\n3️⃣ $5,000 – $10,000\n4️⃣ $10,000 – $25,000\n5️⃣ Over $25,000\n6️⃣ It varies`
    );
  }

  // STEP 9: Revenue
  if (step === 9) {
    user.data.revenue = input;
    user.step = 10;
    await saveUser(user);
    const est = getTaxEstimate(input);
    return reply(res,
      `Based on your revenue, you should be setting aside about $${est.low.toLocaleString()}–$${est.high.toLocaleString()}/month for taxes. This is an estimate for planning — not tax advice.\n\nDo you have a separate savings account just for taxes?\n\n1️⃣ Yes — I'm already doing this\n2️⃣ No\n3️⃣ Not yet but I want to`
    );
  }

  // STEP 10: Tax savings
  if (step === 10) {
    user.data.taxSavings = input;
    user.step = 11;
    await saveUser(user);

    if (input === "1" || input.includes("yes")) {
      return reply(res,
        `That's honestly one of the best habits you can have as a business owner. Keep it up. ✓\n\nLast question: do you sell physical products or taxable services?\n\n1️⃣ Yes — I collect sales tax\n2️⃣ Yes — but I haven't set up sales tax yet\n3️⃣ No — I'm a service business\n4️⃣ Not sure`
      );
    }

    return reply(res,
      `Here's my #1 suggestion: open a free savings account this week and label it "Taxes Only."\n\nEvery time money comes in, move 25% there before you spend anything. It doesn't have to be perfect — it just has to exist.\n\nWant me to remind you Friday to set that up?\n\n1️⃣ Yes, remind me Friday\n2️⃣ I'll do it today\n3️⃣ I already have something like this`
    );
  }

  // STEP 11: Sales tax → wrap up onboarding
  if (step === 11) {
    user.data.salesTax = input;
    user.step = 12;
    await saveUser(user);

    // Mark onboarding complete in Supabase
    await supabase.from("members")
      .update({ onboarding_complete: true, onboarding_completed_at: new Date().toISOString() })
      .eq("phone", from);

    const est = getTaxEstimate(user.data.revenue);
    const reportInfo = getStateReport(user.data.state);

    // Send wrap-up summary
    let summaryMsg = `We're all set, ${user.data.name || "friend"}. Here's what I've got on you:\n\n🏢 ${user.data.businessName || "Your business"}\n📍 ${user.data.state} · ${user.data.entityType}\n📅 Annual report: ${reportInfo}\n💰 Tax savings target: $${est.low.toLocaleString()}–$${est.high.toLocaleString()}/month\n\nI'll reach out before anything is due. You won't hear from me unless something needs your attention — and when I do text, it matters.\n\n📸 Any time, text me a photo of a receipt, tax paper or mail and I'll file it (FileFirm plan, text UPGRADE).\n💻 Your dashboard at getfilefirm.com/app/ shows your deadlines and everything filed. Text DASHBOARD if you need the link.\n\nYou've got this. 🤝 — Cadence`;

    // Send vCard follow-up once — guard against double-send (Twilio retries, rollbacks, etc.)
    if (!user.data.contactSent) {
      user.data.contactSent = true;
      await saveUser(user);

      setTimeout(async () => {
        try {
          const client = twilio(
            process.env.TWILIO_ACCOUNT_SID,
            process.env.TWILIO_AUTH_TOKEN
          );
          await client.messages.create({
            body: `One more thing — save me as a contact so you always know it's me texting you. 👇`,
            from: process.env.TWILIO_PHONE_NUMBER,
            to: from
          });
          await client.messages.create({
            body: '',
            from: process.env.TWILIO_PHONE_NUMBER,
            to: from,
            mediaUrl: ['https://getfilefirm.com/cadence.vcf']
          });
        } catch (err) {
          console.error('vCard send error:', err.message);
        }
      }, 3000);
    }

    // Questions held back from photos sent during setup
    try {
      const { data: pend } = await supabase.from("deadlines").select("title,due_date").eq("member_phone", from).eq("status", "pending");
      if (pend && pend.length) {
        summaryMsg += "\n\nOne thing from the photos you sent: " + pend.map((p) => `${p.title}, due ${p.due_date}`).join("; ") + ". Reply YES and I'll remind you before it's due, or NO to skip.";
      } else {
        const { data: rec } = await supabase.from("documents").select("id").eq("member_phone", from).eq("status", "received").limit(1);
        if (rec && rec.length) {
          user.data.lastPhotoReceived = new Date().toISOString();
          await saveUser(user);
          summaryMsg += "\n\nYou also sent a photo I couldn't read clearly. Is it a receipt or a piece of mail?\n\n1️⃣ Receipt\n2️⃣ Mail or government document\n3️⃣ Something else";
        }
      }
    } catch (e) { /* held questions are a nicety; never lose the wrap-up */ }

    return reply(res, summaryMsg);
  }

  // STEP 12+: Ongoing conversation
  await supabase.from("members")
    .update({ last_active: new Date().toISOString() })
    .eq("phone", from);

  // A formation member writing in after the intake: pass it to the team instead of a generic reply.
  if (user.data.formation && user.data.formationStatus !== "filed" && /^(thanks?|thank you|ok(ay)?|got it|k|cool|great|perfect)[.! ]*$/i.test(body)) {
    return reply(res, "You're welcome. The team will text you soon. — FileFirm");
  }
  if (user.data.formation && user.data.formationStatus !== "filed" && support && body) {
    try {
      await support.submit({ phone: from, body, channel: "sms" });
      return reply(res, "Got it. I sent that to the FileFirm team. They'll text you back from this number, usually within one business day. — FileFirm");
    } catch (err) {
      console.error("[formation] message to team not saved:", err.message);
      if (err.safe) return reply(res, err.message);
    }
  }

  return reply(res,
    `Got it. Reply MENU to see what I can do, or STATUS to check where your business stands. I'll reach out when something needs your attention. — Cadence 🤝`
  );
});

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

// ── Cadence vCard (served from public/cadence.vcf) ───────────────────────

// ── Privacy Policy and Terms (see legal.js) ──
legal.mountLegal(app);

// ── Cadence vCard ─────────────────────────────────────────────────────────
app.get("/cadence.vcf", (req, res) => {
  res.setHeader("Content-Type", "text/vcard; charset=utf-8");
  res.setHeader("Content-Disposition", "attachment; filename=\"Cadence.vcf\"");
  res.sendFile(path.join(__dirname, "public", "cadence.vcf"));
});

// ── State Guides ──────────────────────────────────────────────────────────
app.get("/partners", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "partners.html"));
});

app.get("/guides", (req, res) => {
  try {
    const g = loadGuides();
    return res.type("html").send(guideSeo.renderIndex(g.html, g.data));
  } catch (e) {
    console.error("[guides] index render failed:", e.message);
    res.sendFile(path.join(__dirname, "public", "guides.html"));
  }
});

// Per-state guide pages: same page, but title/description/canonical/heading are written for that state so search
// engines (and link previews) see a distinct page for each of the 50 state guides.
const guideSeo = require("./guideSeo");
const SITE = "https://getfilefirm.com";
const escHtml = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
let guideCache = null;
function loadGuides() {
  if (guideCache) return guideCache;
  const html = require("fs").readFileSync(path.join(__dirname, "public", "guides.html"), "utf8");
  const a = html.indexOf("const guides = {"), b = html.indexOf("\n};", a);
  const data = require("vm").runInNewContext("(" + html.slice(a + "const guides = ".length, b + 2) + ")");
  const sa = html.indexOf("const steps = ["), sb = html.indexOf("\n];", sa);
  const steps = require("vm").runInNewContext("(" + html.slice(sa + "const steps = ".length, sb + 2) + ")");
  return (guideCache = { html, data, steps });
}
// ── Formation page: the filing service. State list comes from the states whose guide data we have checked. ──
const formationFees = require("./formationFees"), formationPricing = require("./formationPricing");
app.get("/formation", (req, res) => {
  let g;
  try { g = loadGuides(); } catch (e) { console.error("[formation] guide data:", e.message); return res.redirect(302, "/"); }
  const ga = g.data.georgia || {};
  const slugs = Object.keys(g.data).filter((k) => guideSeo.VERIFIED.has(k)).sort((a, b) => g.data[a].name.localeCompare(g.data[b].name));
  const ff = formationFees.georgia;
  const feesJson = JSON.stringify(Object.fromEntries(Object.keys(formationFees).map((k) => [formationFees[k].name, formationFees[k].llcFee]))).replace(/</g, "\\u003c");
  const fill = { PRICE: String(formationPricing.packagePrice), STATE_COUNT: String(slugs.length), STATE_OPTIONS: slugs.map((k) => `<option>${escHtml(g.data[k].name)}</option>`).join(""), FEES_JSON: feesJson,
    ADDONS_STATIC: formationPricing.addons.map((x) => `<div class="r" style="display:flex;justify-content:space-between;gap:14px;padding:12px 0;border-top:1px solid #E1E6F2"><span><strong>${escHtml(x.label)}</strong><small style="display:block;color:#5A6A80;font-size:14px;line-height:1.4">${escHtml(x.note)}</small></span><b>+$${x.price}${x.per ? "/" + escHtml(x.per) : ""}</b></div>`).join(""),
    INCLUDES: formationPricing.includes.map((x) => `<li>${escHtml(x)}</li>`).join(""),
    ADDONS: formationPricing.addons.map((x) => `<label class="ad"><input type="checkbox" name="addon" value="${escHtml(x.id)}" data-price="${x.price}"${x.per ? ' data-recurring="1"' : ""}/><span><strong>${escHtml(x.label)}</strong> <b>+$${x.price}${x.per ? "/" + escHtml(x.per) : ""}</b><small>${escHtml(x.note)}</small></span></label>`).join("") };
  const html = require("fs").readFileSync(path.join(__dirname, "public", "formation.html"), "utf8").replace(/\{\{(\w+)\}\}/g, (m, k) => (k in fill ? fill[k] : m));
  res.set("Cache-Control", "public, max-age=300").type("html").send(html);
});

app.get("/guides/:state", (req, res) => {
  let g;
  try { g = loadGuides(); } catch (e) { console.error("[guides] could not read state data:", e.message); return res.sendFile(path.join(__dirname, "public", "guides.html")); }
  const slug = String(req.params.state || "").toLowerCase();
  const st = Object.prototype.hasOwnProperty.call(g.data, slug) ? g.data[slug] : null;
  if (!st) return res.redirect(302, "/guides");
  const title = `${st.name} LLC Annual Report: Deadline, Fee & How to File | FileFirm`;
  const desc = `${st.name} annual report deadline: ${st.deadline}. Fee: ${st.fee}. Step-by-step filing guide, the official state portal link, and free text reminders before it is due.`;
  const url = `${SITE}/guides/${slug}`;
  let h = g.html;
  h = h.replace(/<title>[\s\S]*?<\/title>/, `<title>${escHtml(title)}</title>`)
    .replace(/<meta name="description" content="[^"]*"\/?>/, `<meta name="description" content="${escHtml(desc)}"/>`)
    .replace(/<link rel="canonical" href="[^"]*"\/?>/, `<link rel="canonical" href="${url}"/>`)
    .replace(/<meta property="og:title" content="[^"]*"\/?>/, `<meta property="og:title" content="${escHtml(title)}"/>`)
    .replace(/<meta property="og:description" content="[^"]*"\/?>/, `<meta property="og:description" content="${escHtml(desc)}"/>`)
    .replace(/<meta property="og:url" content="[^"]*"\/?>/, `<meta property="og:url" content="${url}"/>`)
    .replace(/<meta name="twitter:title" content="[^"]*"\/?>/, `<meta name="twitter:title" content="${escHtml(title)}"/>`)
    .replace(/<meta name="twitter:description" content="[^"]*"\/?>/, `<meta name="twitter:description" content="${escHtml(desc)}"/>`)
    .replace("<h1>State Business Filing &amp; Tax Guides</h1>", `<h1>${escHtml(st.name)} Business Annual Report &amp; Tax Guide</h1>`);
  // Put the real content in the HTML (not only in JavaScript) so search engines can read it.
  try { h = guideSeo.renderState(h, slug, st, g.data, g.steps); }
  catch (e) { console.error("[guides] server render failed for", slug + ":", e.message); }
  res.type("html").send(h);
});

// ── Search engine files ──────────────────────────────────────────────────
app.get("/robots.txt", (req, res) => {
  res.type("text/plain").send(`User-agent: *\nAllow: /\nDisallow: /backoffice/\nDisallow: /api/\nDisallow: /webhooks/\n\nSitemap: ${SITE}/sitemap.xml\n`);
});
app.get("/sitemap.xml", (req, res) => {
  let slugs = [];
  try { slugs = Object.keys(loadGuides().data); } catch (e) { /* sitemap still lists the main pages */ }
  const urls = ["/", "/formation", "/guides", "/partners", "/ein.html", ...slugs.map((x) => "/guides/" + x)];
  res.type("application/xml").send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    urls.map((u) => `  <url><loc>${SITE}${u}</loc>${u.startsWith("/guides/") ? `<lastmod>${guideSeo.CHECKED_ISO}</lastmod>` : ""}</url>`).join("\n") + `\n</urlset>\n`);
});

// ── Health check ─────────────────────────────────────────────────────────
app.get("/health", (req, res) => {
  res.json({ status: "ok", service: "FileFirm / Cadence", time: new Date().toISOString() });
});

const PORT = process.env.PORT || 3000;
if (process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_PHONE_NUMBER && process.env.DISABLE_REMINDERS !== "1") {
  const tw = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
  const sendOut = (to, body) => tw.messages.create({ body, from: process.env.TWILIO_PHONE_NUMBER, to });
  reminders.startReminderLoop(supabase, sendOut);
  require("./nudges").startNudgeLoop(supabase, sendOut);
}
app.listen(PORT, () => console.log(`FileFirm / Cadence running on port ${PORT}`));
