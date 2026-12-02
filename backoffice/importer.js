// Turns whatever the old browser-based Back Office saved into normalized member records.
// Pure functions only (no database) so they can be tested on their own.
// The raw payload is ALWAYS stored untouched by the caller; this only decides what to apply.

const ALIASES = {
  phone:         ["phone", "phonenumber", "mobile", "cell", "tel", "telephone"],
  name:          ["firstname", "first_name", "name", "fullname", "member", "membername", "customer"],
  email:         ["email", "emailaddress"],
  joined:        ["joined", "joindate", "joinedat", "joinedon", "signupdate", "signup_date", "signedup", "createdat", "created_at", "membersince"],
  businessStart: ["businessstart", "businessstartdate", "business_start_date", "registrationdate", "registration_date", "formationdate", "registeredon", "startdate", "dateregistered"],
  status:        ["registrationstatus", "registration_status", "regstatus", "status"],
  nextDue:       ["nextdue", "nextduedate", "next_due_date", "duedate", "due"],
  verified:      ["lastverified", "last_verified", "lastverifieddate", "verifiedat", "verified", "lastchecked"],
  notes:         ["notes", "note", "comments", "comment"],
  followUp:      ["followup", "follow_up", "followups", "nextaction", "todo"],
  businessName:  ["businessname", "business_name", "business", "company"],
};
const norm = (k) => String(k).toLowerCase().replace(/[\s\-]/g, "");

function pick(rec, group) {
  const wanted = ALIASES[group];
  for (const k of Object.keys(rec)) if (wanted.includes(norm(k))) {
    const v = rec[k];
    if (v !== null && v !== undefined && String(v).trim() !== "") return v;
  }
  return undefined;
}

function normalizePhone(v) {
  if (v === undefined || v === null) return null;
  const d = String(v).replace(/\D/g, "");
  if (d.length === 10) return "+1" + d;
  if (d.length === 11 && d[0] === "1") return "+" + d;
  return null;
}

function toISODate(v) {
  if (v === undefined || v === null || String(v).trim() === "") return null;
  const s = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) { const d = new Date(s + "T00:00:00Z"); return !isNaN(d) && d.toISOString().slice(0, 10) === s ? s : null; }
  const t = Date.parse(s);
  if (isNaN(t)) return null;
  const d = new Date(t);
  // Parsed in local time; use local parts so "3/14/2020" stays March 14.
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function toStatus(v) {
  if (v === undefined) return null;
  const s = String(v).toLowerCase();
  if (/not.?started|none|no\b|haven.?t/.test(s)) return "not_started";
  if (/follow/.test(s)) return "needs_follow_up";
  if (/progress|pending|submitted|filed|waiting|working/.test(s)) return "in_progress";
  if (/regist|done|complete|active|good|yes/.test(s)) return "registered";
  return null;
}

const looksLikeRecord = (o) => o && typeof o === "object" && !Array.isArray(o) &&
  Object.keys(o).some((k) => ALIASES.phone.includes(norm(k)) || ALIASES.email.includes(norm(k)));

// Finds arrays of member-like objects anywhere in the payload (also inside JSON strings,
// which is how localStorage values are stored).
function extractRecords(payload, depth = 0, out = []) {
  if (depth > 4 || payload === null || payload === undefined) return out;
  if (typeof payload === "string") {
    const t = payload.trim();
    if ((t.startsWith("[") || t.startsWith("{")) && t.length > 2) { try { extractRecords(JSON.parse(t), depth + 1, out); } catch (_) {} }
    return out;
  }
  if (Array.isArray(payload)) {
    const recs = payload.filter(looksLikeRecord);
    if (recs.length) out.push(...recs);
    else payload.forEach((x) => extractRecords(x, depth + 1, out));
    return out;
  }
  if (typeof payload === "object") {
    if (looksLikeRecord(payload)) { out.push(payload); return out; }
    for (const v of Object.values(payload)) extractRecords(v, depth + 1, out);
  }
  return out;
}

// One normalized record per phone number; blanks in a later duplicate never erase earlier values.
function normalizeAll(payload) {
  const found = extractRecords(payload);
  const byPhone = new Map(); const skipped = []; let duplicates = 0;
  found.forEach((rec, i) => {
    const phone = normalizePhone(pick(rec, "phone"));
    if (!phone) { skipped.push({ index: i, reason: "no usable US phone number", sample: pick(rec, "name") || pick(rec, "email") || null }); return; }
    const row = {
      phone,
      first_name: pick(rec, "name") ? String(pick(rec, "name")).trim().split(/\s+/)[0] : null,
      email: pick(rec, "email") ? String(pick(rec, "email")).trim().toLowerCase() : null,
      joined: toISODate(pick(rec, "joined")),
      business_name: pick(rec, "businessName") ? String(pick(rec, "businessName")).trim() : null,
      business_start_date: toISODate(pick(rec, "businessStart")),
      registration_status: toStatus(pick(rec, "status")),
      next_due_date: toISODate(pick(rec, "nextDue")),
      last_verified: toISODate(pick(rec, "verified")),
      note: pick(rec, "notes") ? String(pick(rec, "notes")).trim() : null,
      follow_up: pick(rec, "followUp") ? String(pick(rec, "followUp")).trim() : null,
    };
    if (byPhone.has(phone)) {
      duplicates++;
      const prev = byPhone.get(phone);
      for (const k of Object.keys(row)) if (prev[k] == null && row[k] != null) prev[k] = row[k];
    } else byPhone.set(phone, row);
  });
  return { rows: [...byPhone.values()], skipped, duplicates, found: found.length };
}

module.exports = { normalizeAll, extractRecords, normalizePhone, toISODate, toStatus };
