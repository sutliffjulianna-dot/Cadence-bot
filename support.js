// Support inbox. A member texts SUPPORT (or writes in the dashboard); the question is saved and texted to the
// owner's phone. The owner answers by texting "#<number> answer" to the Cadence number, or from Back Office.
const MAX_BODY = 1000, MAX_PER_HOUR = 10, FOLLOWUP_MS = 24 * 3600 * 1000;
const EMAIL = () => (/^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(process.env.SUPPORT_EMAIL || "") ? process.env.SUPPORT_EMAIL : "hello@getfilefirm.com");

function normalizePhone(raw) {
  const d = String(raw || "").replace(/\D/g, "");
  if (d.length === 10) return "+1" + d;
  if (d.length === 11 && d[0] === "1") return "+" + d;
  return null;
}
const SUPPORT_WORDS = new Set(["support", "human", "customer service", "talk to a person", "talk to a human", "talk to someone", "speak to someone", "speak to a person"]);
// Words the bot already understands. These are never mistaken for a support follow-up.
const BOT_WORDS = new Set(["yes", "no", "done", "1", "2", "3", "4", "5", "status", "menu", "help", "taxes", "filing", "dashboard", "login", "upgrade", "subscribe", "billing", "pricing", "stop", "start", "unstop", "cancel", "hello", "hi"]);

const fail = (status, message) => Object.assign(new Error(message), { status, safe: true });

function createSupport({ supabase, send, alertPhone, now = () => Date.now(), log = console }) {
  const admin = normalizePhone(alertPhone);
  const clean = (t) => String(t == null ? "" : t).replace(/\r/g, "").trim().slice(0, MAX_BODY);
  const member = async (phone) => (await supabase.from("members").select("phone,first_name,business_name,opted_out").eq("phone", phone).maybeSingle()).data || null;

  async function submit({ phone, body, channel = "sms" }) {
    const text = clean(body);
    if (!text) throw fail(400, "Write your question first.");
    const since = new Date(now() - 3600 * 1000).toISOString();
    const { data: recent } = await supabase.from("support_messages").select("id").eq("member_phone", phone).eq("direction", "in").gte("created_at", since);
    if ((recent || []).length >= MAX_PER_HOUR) throw fail(429, `That's a lot of messages in a short time. Please wait a bit, or email ${EMAIL()}.`);
    const { data, error } = await supabase.from("support_messages").insert({ member_phone: phone, direction: "in", body: text, channel, handled: false, created_at: new Date(now()).toISOString() }).select("id").single();
    if (error || !data) throw new Error("could not save support message: " + (error && error.message));
    if (admin) {
      try {
        const m = await member(phone);
        await send(admin, `Support #${data.id} from ${(m && m.first_name) || "a member"} (${phone.replace(/^\+1/, "")}) via ${channel}:\n${text.slice(0, 320)}\n\nReply to this text with: #${data.id} your answer`);
      } catch (e) { log.error("[support] alert failed:", e.message); }
    }
    return { id: data.id };
  }

  async function markHandled(phone) {
    await supabase.from("support_messages").update({ handled: true }).eq("member_phone", phone).eq("direction", "in").eq("handled", false);
  }

  // Send the owner's answer to the member by text, keep it in the thread, and close their open questions.
  async function reply({ phone, body, channel = "sms" }) {
    const text = clean(body);
    if (!text) throw fail(400, "Write a reply first.");
    const m = await member(phone);
    if (!m) throw fail(404, "No such member.");
    if (m.opted_out) throw fail(409, "This member has opted out of texts, so the reply was not sent.");
    await send(phone, text);   // send first: if it fails nothing is recorded as answered
    await supabase.from("support_messages").insert({ member_phone: phone, direction: "out", body: text, channel, handled: true, created_at: new Date(now()).toISOString() });
    await markHandled(phone);
    return { name: m.first_name || phone };
  }

  // The owner texting "#12 answer" from the alert phone. Returns null when the text is not that.
  async function relayFromAdmin(from, body) {
    if (!admin || normalizePhone(from) !== admin) return null;
    const m = /^#(\d{1,9})\s+([\s\S]+)$/.exec(String(body || "").trim());
    if (!m) return null;
    const { data: row } = await supabase.from("support_messages").select("member_phone").eq("id", Number(m[1])).eq("direction", "in").maybeSingle();
    if (!row) return { reply: `I couldn't find support message #${m[1]}.` };
    try { const r = await reply({ phone: row.member_phone, body: m[2], channel: "sms" }); return { reply: `Sent to ${r.name} ✓` }; }
    catch (e) { return { reply: "That didn't send: " + (e.safe ? e.message : "something went wrong, try Back Office.") }; }
  }

  // After the owner has answered, the member's next texts (within a day) are a conversation, not commands.
  async function recentlyAnswered(phone) {
    const since = new Date(now() - FOLLOWUP_MS).toISOString();
    const { data } = await supabase.from("support_messages").select("id").eq("member_phone", phone).eq("direction", "out").gte("created_at", since);
    return (data || []).length > 0;
  }

  async function thread(phone, limit = 40) {
    const { data } = await supabase.from("support_messages").select("id,direction,body,channel,created_at").eq("member_phone", phone);
    return (data || []).sort((a, b) => (a.created_at > b.created_at ? 1 : a.created_at < b.created_at ? -1 : a.id - b.id)).slice(-limit).map((x) => ({ id: x.id, direction: x.direction, body: x.body, channel: x.channel, created_at: x.created_at }));
  }

  return { submit, reply, relayFromAdmin, recentlyAnswered, thread, adminConfigured: !!admin };
}

module.exports = { createSupport, SUPPORT_WORDS, BOT_WORDS, normalizePhone, MAX_BODY };
