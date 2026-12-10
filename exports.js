// Records export: a member saves their own filed documents (photos plus short descriptions) as a ZIP
// organised by year and month, or opens a printable statement. Everything here reads only rows whose
// member_phone is the caller's. Nothing about a document is ever put in a text message; texts carry a
// notice or a short-lived, single-use link and nothing else.
const crypto = require("crypto");
const { ZipArchive } = require("archiver");

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MAX_FILES = 400, MAX_BYTES = 250 * 1024 * 1024, LINK_TTL_MS = 15 * 60 * 1000, MAX_LINKS_PER_HOUR = 5;
const EXT = { "image/jpeg": "jpg", "image/png": "png", "image/gif": "gif", "image/webp": "webp", "application/pdf": "pdf" };
const FOLDER_NAMES = { tax: "Tax", receipts: "Receipts", mail: "Mail", insurance: "Insurance", legal: "Legal", bank: "Bank", formation: "Formation", other: "Other" };
const KIND_NAMES = { receipt: "Receipt", invoice: "Invoice", mail: "Mail", tax: "Tax", legal: "Legal", insurance: "Insurance", bank: "Bank", license: "License", other: "Document", unreadable: "Unreadable" };

const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const usd = (c) => (c == null ? "" : "$" + (Number(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const slug = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "document";
const hashToken = (t) => crypto.createHash("sha256").update("export|" + t).digest("hex");

// scope: {kind:"all"} | {kind:"year", year} | {kind:"month", year, month}
function parseScope(q) {
  q = q || {};
  const kind = q.scope || q.kind || "all";
  const year = Number(q.year), month = Number(q.month);
  if (kind === "all") return { kind: "all" };
  if (!Number.isInteger(year) || year < 1990 || year > 2100) return null;
  if (kind === "year") return { kind: "year", year };
  if (kind === "month" && Number.isInteger(month) && month >= 1 && month <= 12) return { kind: "month", year, month };
  return null;
}
const scopeLabel = (s) => (s.kind === "all" ? "All records" : s.kind === "year" ? String(s.year) : MONTHS[s.month - 1] + " " + s.year);
const effDate = (d) => d.doc_date || String(d.created_at || "").slice(0, 10) || "";
const docYear = (d) => d.tax_year || (/^\d{4}/.test(effDate(d)) ? Number(effDate(d).slice(0, 4)) : null);
function inScope(d, s) {
  if (s.kind === "all") return true;
  if (s.kind === "year") return docYear(d) === s.year;
  const e = effDate(d);
  return e.slice(0, 7) === s.year + "-" + String(s.month).padStart(2, "0");
}
const docName = (d) => d.title || d.vendor || KIND_NAMES[d.doc_type || d.category] || "Document";
function fileName(d) { return (effDate(d) || "undated") + "_" + slug(docName(d)) + "_" + d.id + "." + (EXT[d.media_type] || "bin"); }
function folderPath(d) { const e = effDate(d); return (docYear(d) || "Undated") + "/" + (/^\d{4}-\d{2}/.test(e) ? e.slice(5, 7) + "-" + MONTHS[Number(e.slice(5, 7)) - 1] : "No-date"); }
const hasFile = (d) => !!d.storage_path;

function csvCell(v) { let s = String(v == null ? "" : v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
function csv(docs) {
  const head = ["Date", "Tax year", "Folder", "What", "Vendor", "Amount", "Due date", "Description", "File"];
  return [head].concat(docs.map((d) => [effDate(d), docYear(d) || "", FOLDER_NAMES[d.folder] || "", KIND_NAMES[d.doc_type || d.category] || "Document", d.vendor || "", d.amount_cents != null ? (d.amount_cents / 100).toFixed(2) : "", d.due_date || "", d.summary || "", hasFile(d) ? folderPath(d) + "/" + fileName(d) : (d.media_url || "")])).map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

// A printable page. imgSrc(d) gives the picture's address (a relative path in the ZIP, or the signed-in file route online).
function statementHtml({ member, docs, scope, imgSrc, generated }) {
  const sorted = docs.slice().sort((a, b) => (effDate(a) < effDate(b) ? -1 : effDate(a) > effDate(b) ? 1 : a.id - b.id));
  const byFolder = {};
  sorted.forEach((d) => { const k = FOLDER_NAMES[d.folder] || "Other"; byFolder[k] = byFolder[k] || { n: 0, cents: 0 }; byFolder[k].n++; byFolder[k].cents += Number(d.amount_cents || 0); });
  const total = sorted.reduce((n, d) => n + Number(d.amount_cents || 0), 0);
  const who = esc(member.business_name || member.first_name || "FileFirm member");
  const rows = sorted.map((d) => '<tr><td>' + esc(effDate(d)) + '</td><td>' + esc(docName(d)) + (d.vendor && d.vendor !== docName(d) ? "<br><small>" + esc(d.vendor) + "</small>" : "") + "</td><td>" + esc(FOLDER_NAMES[d.folder] || "Other") + '</td><td class="r">' + esc(usd(d.amount_cents)) + "</td><td>" + esc(d.summary || "") + "</td></tr>").join("");
  const pics = sorted.filter((d) => hasFile(d) && /^image\//.test(d.media_type || "")).map((d) => '<figure><img src="' + esc(imgSrc(d)) + '" alt="' + esc(docName(d)) + '" loading="lazy"><figcaption><strong>' + esc(docName(d)) + "</strong> · " + esc(effDate(d)) + (d.amount_cents != null ? " · " + esc(usd(d.amount_cents)) : "") + (d.summary ? "<br>" + esc(d.summary) : "") + "</figcaption></figure>").join("");
  const pdfs = sorted.filter((d) => hasFile(d) && d.media_type === "application/pdf").map((d) => '<li><a href="' + esc(imgSrc(d)) + '">' + esc(docName(d)) + " (" + esc(effDate(d)) + ")</a></li>").join("");
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>' + who + " records, " + esc(scopeLabel(scope)) + '</title><link rel="icon" href="/favicon.svg" type="image/svg+xml"><style>' +
    "body{font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#0f1b2d;margin:0;padding:28px;max-width:960px;margin-inline:auto}h1{margin:0 0 4px;font-size:24px}h2{margin:28px 0 8px;font-size:18px}.m{color:#5b6779}table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid #dfe4ec;padding:7px 8px;text-align:left;vertical-align:top}th{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:#5b6779}.r{text-align:right;white-space:nowrap}small{color:#5b6779}.note{background:#f3f5f9;border-radius:8px;padding:10px 12px;margin:14px 0;font-size:13px;color:#43506a}figure{margin:16px 0;break-inside:avoid}img{max-width:100%;max-height:640px;border:1px solid #dfe4ec;border-radius:6px}figcaption{font-size:13px;margin-top:4px}.bar{margin:0 0 16px;display:flex;gap:10px}button{font:inherit;padding:8px 14px;border-radius:8px;border:1px solid #1f6feb;background:#1f6feb;color:#fff;cursor:pointer}@media print{.bar{display:none}body{padding:0}}" +
    '</style></head><body><div class="bar"><button id="print" type="button">Print or save as PDF</button></div><h1>' + who + "</h1><div class=\"m\">Records: " + esc(scopeLabel(scope)) + " · " + sorted.length + " document" + (sorted.length === 1 ? "" : "s") + " · prepared " + esc(generated) + "</div>" +
    '<div class="note">These descriptions were read automatically from photos and can contain mistakes. Check them against the pictures. This is a record of what was filed, not tax advice.</div>' +
    "<h2>Totals recorded</h2>" + (Object.keys(byFolder).length ? "<table><tbody>" + Object.keys(byFolder).sort().map((k) => "<tr><td>" + esc(k) + "</td><td>" + byFolder[k].n + ' document' + (byFolder[k].n === 1 ? "" : "s") + '</td><td class="r">' + esc(usd(byFolder[k].cents)) + "</td></tr>").join("") + '<tr><td><strong>All</strong></td><td>' + sorted.length + '</td><td class="r"><strong>' + esc(usd(total)) + "</strong></td></tr></tbody></table>" : '<p class="m">Nothing filed for this period.</p>') +
    "<h2>Documents</h2>" + (rows ? "<table><thead><tr><th>Date</th><th>What</th><th>Folder</th><th class=\"r\">Amount</th><th>Description</th></tr></thead><tbody>" + rows + "</tbody></table>" : '<p class="m">Nothing filed for this period.</p>') +
    (pdfs ? "<h2>PDF files</h2><ul>" + pdfs + "</ul>" : "") + (pics ? "<h2>Pictures</h2>" + pics : "") +
    '<script src="/app/statement.js"></script></body></html>';
}

const fmtET = (ms) => new Date(ms).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " ET";

function createExporter({ supabase, sendSms, now = () => Date.now(), base = () => String(process.env.PUBLIC_URL || "https://getfilefirm.com").replace(/\/+$/, ""), log = console.error }) {
  async function member(phone) {
    const { data } = await supabase.from("members").select("phone,first_name,business_name,opted_out").eq("phone", phone).maybeSingle();
    return data || null;
  }
  async function select(phone, scope) {
    const q = await supabase.from("documents").select("id,doc_type,category,vendor,doc_date,amount_cents,due_date,summary,media_type,media_url,storage_path,file_size,tax_year,folder,title,created_at").eq("member_phone", phone);
    if (q.error) throw new Error("could not read documents");
    return (q.data || []).filter((d) => inScope(d, scope));
  }
  const tooBig = (docs) => docs.length > MAX_FILES || docs.reduce((n, d) => n + Number(d.file_size || 0), 0) > MAX_BYTES;
  const TOO_BIG_MSG = "That is too much to save in one go. Pick a single year or month and try again.";

  async function notify(phone, text) {
    try { const m = await member(phone); if (m && !m.opted_out && sendSms) await sendSms(phone, text); return true; } catch (e) { log("[export] notice failed:", e.message); return false; }
  }
  async function record(phone, kind, scope, count, extra = {}) {
    const r = await supabase.from("record_exports").insert({ member_phone: phone, kind, scope, file_count: count, ...extra });
    if (r && r.error) log("[export] log failed:", r.error.message);
  }

  // Stream a ZIP to `res`. Resolves true when every file made it in.
  async function streamZip(phone, scope, res, docs) {
    const m = (await member(phone)) || {};
    const root = "FileFirm-records-" + slug(scopeLabel(scope));
    const zip = new ZipArchive({ zlib: { level: 6 } });
    const failed = [];
    return new Promise(async (resolve) => {
     try {
      zip.on("error", (e) => { log("[export] zip error:", e.message); res.destroy(); resolve(false); });
      zip.pipe(res);
      res.on("close", () => resolve(res.writableFinished));
      const lines = [];
      for (const d of docs) {
        if (!hasFile(d)) continue;
        try {
          const dl = await supabase.storage.from("documents").download(d.storage_path);
          if (dl.error || !dl.data) throw new Error("missing");
          zip.append(Buffer.from(await dl.data.arrayBuffer()), { name: root + "/" + folderPath(d) + "/" + fileName(d) });
        } catch { failed.push(d.id); lines.push("Could not include: " + docName(d) + " (" + effDate(d) + ")"); }
      }
      const included = docs.filter((d) => !failed.includes(d.id));
      zip.append(statementHtml({ member: m, docs: included, scope, imgSrc: (d) => folderPath(d) + "/" + fileName(d), generated: fmtET(now()) }).replace('<script src="/app/statement.js"></script>', "").replace('<div class="bar"><button id="print" type="button">Print or save as PDF</button></div>', '<div class="bar"><small>Open this page in a browser and use Print to save it as a PDF.</small></div>'), { name: root + "/Statement.html" });
      zip.append(csv(included), { name: root + "/Index.csv" });
      zip.append("FileFirm records: " + scopeLabel(scope) + "\r\nPrepared " + fmtET(now()) + "\r\n\r\nStatement.html  open in a browser; shows each document with its description. Print it to save a PDF.\r\nIndex.csv       the same list for a spreadsheet.\r\nFolders         your files, by year and month.\r\n\r\nThese files are private. Keep them somewhere safe and only share them with people you trust, such as your tax preparer.\r\n" + (lines.length ? "\r\n" + lines.join("\r\n") + "\r\n" : ""), { name: root + "/README.txt" });
      await zip.finalize();
     } catch (e) { log("[export] stream:", e.message); res.destroy(); resolve(false); }
    });
  }

  return {
    parseScope, scopeLabel, select, tooBig, TOO_BIG_MSG, statementHtml, member,

    // Signed-in download. Texts a notice afterwards.
    async download(phone, scope, res) {
      const docs = await select(phone, scope);
      if (!docs.length) return { status: 404, error: "Nothing is filed for that period yet." };
      if (tooBig(docs)) return { status: 413, error: TOO_BIG_MSG };
      res.set({ "Content-Type": "application/zip", "Content-Disposition": 'attachment; filename="FileFirm-records-' + slug(scopeLabel(scope)) + '.zip"', "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
      const ok = await streamZip(phone, scope, res, docs);
      if (ok) {
        await record(phone, "download", scope, docs.length, { used_at: new Date(now()).toISOString() });
        await notify(phone, "FileFirm: your " + scopeLabel(scope) + " records (" + docs.length + " file" + (docs.length === 1 ? "" : "s") + ") were saved from your dashboard at " + fmtET(now()) + ". They are private. If this wasn't you, text SUPPORT right away.");
      }
      return { status: 200 };
    },

    // Text a one-time link (15 minutes) for opening the ZIP on a phone.
    async textLink(phone, scope) {
      const m = await member(phone);
      if (!m) return { status: 404, error: "We couldn't find your account." };
      if (m.opted_out) return { status: 409, error: "Texts are turned off for your number. Reply START to turn them on, or use Download on this page." };
      const docs = await select(phone, scope);
      if (!docs.length) return { status: 404, error: "Nothing is filed for that period yet." };
      if (tooBig(docs)) return { status: 413, error: TOO_BIG_MSG };
      const since = new Date(now() - 3600 * 1000).toISOString();
      const recent = await supabase.from("record_exports").select("id").eq("member_phone", phone).eq("kind", "link").gte("created_at", since);
      if ((recent.data || []).length >= MAX_LINKS_PER_HOUR) return { status: 429, error: "That's a lot of links in an hour. Please try again a bit later." };
      const token = crypto.randomBytes(32).toString("base64url");
      const ins = await supabase.from("record_exports").insert({ member_phone: phone, kind: "link", scope, file_count: docs.length, token_hash: hashToken(token), expires_at: new Date(now() + LINK_TTL_MS).toISOString(), created_at: new Date(now()).toISOString() });
      if (ins && ins.error) { log("[export] link insert:", ins.error.message); return { status: 500, error: "Could not make a link. Please try again." }; }
      try { await sendSms(phone, "FileFirm: tap to save your " + scopeLabel(scope) + " records (" + docs.length + " file" + (docs.length === 1 ? "" : "s") + "). Works once, for 15 minutes. Only open it on your own device.\n" + base() + "/export/" + token + "\nDidn't ask for this? Ignore it and text SUPPORT."); }
      catch (e) { log("[export] link sms failed:", e.message); return { status: 502, error: "The text couldn't be sent. Please try again." }; }
      return { status: 200, ok: true };
    },

    // Link page: shows what will be saved. A GET never uses the link up (phones and scanners preview links).
    async linkPage(token) {
      const row = await this.peek(token);
      return row;
    },
    async peek(token) {
      if (typeof token !== "string" || token.length < 20 || token.length > 80) return null;
      const { data } = await supabase.from("record_exports").select("id,member_phone,scope,file_count,expires_at,used_at").eq("token_hash", hashToken(token)).maybeSingle();
      if (!data || data.used_at || new Date(data.expires_at).getTime() <= now()) return null;
      return data;
    },
    // Claim the link (single use) and stream the ZIP.
    async redeem(token, res) {
      if (typeof token !== "string" || token.length < 20 || token.length > 80) return { status: 410 };
      const h = hashToken(token);
      const claim = await supabase.from("record_exports").update({ used_at: new Date(now()).toISOString() }).eq("token_hash", h).is("used_at", null).gt("expires_at", new Date(now()).toISOString()).select("id,member_phone,scope");
      const row = claim.data && claim.data[0];
      if (!row) return { status: 410 };
      const release = () => supabase.from("record_exports").update({ used_at: null }).eq("id", row.id);
      try {
        const scope = parseScope(row.scope) || { kind: "all" };
        const docs = await select(row.member_phone, scope);
        if (!docs.length || tooBig(docs)) { await release(); return { status: 404 }; }
        res.set({ "Content-Type": "application/zip", "Content-Disposition": 'attachment; filename="FileFirm-records-' + slug(scopeLabel(scope)) + '.zip"', "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" });
        const ok = await streamZip(row.member_phone, scope, res, docs);
        if (!ok) { await release(); return { status: 200 }; }
        await notify(row.member_phone, "FileFirm: your " + scopeLabel(scope) + " records (" + docs.length + " file" + (docs.length === 1 ? "" : "s") + ") were saved at " + fmtET(now()) + " using the link we texted. They are private. If this wasn't you, text SUPPORT right away.");
        return { status: 200 };
      } catch (e) { log("[export] redeem:", e.message); await release(); return res.headersSent ? { status: 200 } : { status: 500 }; }
    },
  };
}

function linkPageHtml({ scope, count, token }) {
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><title>Save your records</title><link rel="icon" href="/favicon.svg" type="image/svg+xml"><style>body{font:16px/1.5 system-ui,-apple-system,sans-serif;color:#0f1b2d;background:#f3f5f9;margin:0;display:grid;place-items:center;min-height:100vh;padding:20px}main{background:#fff;border-radius:14px;padding:28px;max-width:420px;box-shadow:0 2px 14px rgba(15,27,45,.08)}h1{font-size:22px;margin:0 0 8px}p{color:#43506a}button{font:inherit;width:100%;padding:12px;border-radius:10px;border:0;background:#1f6feb;color:#fff;cursor:pointer;margin-top:10px}</style></head><body><main><h1>Save your records</h1><p><strong>' + esc(scopeLabel(scope)) + "</strong>: " + count + " file" + (count === 1 ? "" : "s") + ' with a short description of each. This link works once and expires 15 minutes after it was texted.</p><form method="post" action="/export/' + esc(token) + '/download"><button type="submit">Download my records</button></form><p style="font-size:13px">They are private. Only open this on your own phone or computer.</p></main></body></html>';
}
const goneHtml = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Link expired</title><link rel="icon" href="/favicon.svg" type="image/svg+xml"><style>body{font:16px/1.5 system-ui,sans-serif;color:#0f1b2d;background:#f3f5f9;display:grid;place-items:center;min-height:100vh;margin:0;padding:20px}main{background:#fff;border-radius:14px;padding:28px;max-width:420px}</style></head><body><main><h1 style="font-size:22px;margin:0 0 8px">This link has expired</h1><p>Links work once and last 15 minutes. Log in at <a href="/app/">getfilefirm.com/app</a> and choose Save my records to get a new one.</p></main></body></html>';

module.exports = { createExporter, parseScope, scopeLabel, inScope, statementHtml, linkPageHtml, goneHtml, csv, fileName, folderPath, hashToken, MAX_FILES, MAX_BYTES, LINK_TTL_MS };
