// Filing for links members text in. Fetch the page safely -> read it -> file it.
// A member can text any address, so the fetch is locked down: public https only, checked at connect time,
// short timeout, small size, no cookies, and the page's text is handed to the reader as data, never as instructions.
const dns = require("dns");
const https = require("https");
const net = require("net");
const docs = require("./docs");

const MAX_PAGE_BYTES = 1500000, MAX_IMAGE_BYTES = 10 * 1024 * 1024, TIMEOUT_MS = 12000, MAX_REDIRECTS = 3, MAX_LINKS = 3;

function extractUrls(body) {
  const found = String(body || "").match(/https?:\/\/[^\s<>"']+/gi) || [];
  const out = [];
  for (let u of found) {
    u = u.replace(/[.,;:!?)\]}>]+$/, "").replace(/^http:\/\//i, "https://");
    let host = ""; try { host = new URL(u).hostname; } catch { continue; }
    if (/(^|\.)getfilefirm\.com$/i.test(host)) continue; // our own links are not documents
    if (u.length <= 2000 && !out.includes(u)) out.push(u);
  }
  return out.slice(0, MAX_LINKS);
}

function privateV4(ip) {
  const [a, b, c] = ip.split(".").map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0 && c === 0) || (a === 198 && (b === 18 || b === 19));
}
function isPrivateIp(ip) {
  if (net.isIPv4(ip)) return privateV4(ip);
  if (net.isIPv6(ip)) {
    const l = ip.toLowerCase();
    const mapped = l.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/); if (mapped) return privateV4(mapped[1]);
    const first = parseInt(l.split(":")[0] || "0", 16);
    return !(first >= 0x2000 && first <= 0x3fff) || l.startsWith("2001:db8"); // only global unicast is allowed
  }
  return true;
}
// Resolve at connect time and refuse private answers, so a name that points inside our network (or changes its mind) is blocked.
function guardedLookup(lookup = dns.lookup) {
  return (hostname, opts, cb) => {
    if (typeof opts === "function") { cb = opts; opts = {}; }
    lookup(hostname, { all: true }, (err, addrs) => {
      if (err) return cb(err);
      if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) return cb(new Error("blocked address"));
      if (opts && opts.all) return cb(null, addrs);
      cb(null, addrs[0].address, addrs[0].family);
    });
  };
}

function fetchPage(rawUrl, { request = https.request, lookup = guardedLookup(), redirects = MAX_REDIRECTS } = {}) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(rawUrl); } catch { return reject(new Error("bad link")); }
    if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return reject(new Error("link not allowed"));
    if (net.isIP(u.hostname.replace(/^\[|\]$/g, "")) && isPrivateIp(u.hostname.replace(/^\[|\]$/g, ""))) return reject(new Error("blocked address"));
    if (/^localhost$|\.local$|\.internal$/i.test(u.hostname)) return reject(new Error("blocked address"));
    const req = request({ protocol: "https:", hostname: u.hostname, port: 443, path: u.pathname + u.search, method: "GET", lookup, timeout: TIMEOUT_MS,
      headers: { "User-Agent": "FileFirmBot/1.0 (+https://getfilefirm.com)", Accept: "text/html,text/plain,image/*;q=0.8", "Accept-Encoding": "identity" } }, (res) => {
      const code = res.statusCode || 0;
      if (code >= 300 && code < 400 && res.headers.location) {
        res.resume();
        if (redirects <= 0) return reject(new Error("too many redirects"));
        let next; try { next = new URL(res.headers.location, u).toString(); } catch { return reject(new Error("bad redirect")); }
        return fetchPage(next, { request, lookup, redirects: redirects - 1 }).then(resolve, reject);
      }
      if (code < 200 || code >= 300) { res.resume(); return reject(new Error("page returned " + code)); }
      const type = String(res.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
      const cap = type.startsWith("image/") ? MAX_IMAGE_BYTES : MAX_PAGE_BYTES;
      const chunks = []; let n = 0;
      res.on("data", (c) => { n += c.length; if (n > cap) { req.destroy(new Error("page too large")); return; } chunks.push(c); });
      res.on("end", () => resolve({ type, buffer: Buffer.concat(chunks), url: u.toString() }));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("link timed out")));
    req.on("error", reject);
    req.end();
  });
}

const ENT = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " " };
function htmlToText(html) {
  let h = String(html);
  const title = (h.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "";
  const desc = (h.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) || [])[1] || "";
  h = h.replace(/<!--[\s\S]*?-->/g, " ").replace(/<(script|style|noscript|svg|head)[\s\S]*?<\/\1>/gi, " ").replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d|table)>/gi, "\n").replace(/<[^>]+>/g, " ");
  h = (title + "\n" + desc + "\n" + h).replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (m) => ENT[m]).replace(/[ \t\f\v ]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
  return h;
}

const NEEDS_LOGIN = "I saved the link but couldn't read it. It may need a login. Send me a screenshot or photo of it and I'll file that.";

// Returns { filed: [messages], notes: [messages] } and never throws.
async function fileLinks({ supabase, phone, urls, ai = docs.aiEnabled(), getPage = fetchPage, fetchImpl = fetch }) {
  const out = { filed: [], notes: [] };
  for (const url of urls.slice(0, MAX_LINKS)) {
    let page;
    try { page = await getPage(url); }
    catch (e) {
      console.error("[links] could not open:", e.message);
      if (/blocked|not allowed|bad link/.test(e.message)) { out.notes.push("I can't open that link."); continue; }
      page = null;
    }
    const ins = await supabase.from("documents").insert({ member_phone: phone, media_url: url, media_type: page ? page.type : null, source: "link", status: "received", created_at: new Date().toISOString() }).select("id").single();
    if (ins.error) { console.error("[links] could not record link:", ins.error.message); out.notes.push("I couldn't save that link. Please try again in a minute."); continue; }
    const doc = { id: ins.data.id };
    const markFail = async (why) => { await supabase.from("documents").update({ read_error: String(why).slice(0, 200), needs_review: true }).eq("id", doc.id); out.notes.push(NEEDS_LOGIN); };
    if (!page) { await markFail("could not open"); continue; }
    if (!ai) { await supabase.from("documents").update({ needs_review: true, category: "mail", status: "filed", summary: "Link saved, not read yet" }).eq("id", doc.id); out.filed.push("Saved that link to your documents. ✓"); continue; }
    try {
      let r;
      if (docs.READABLE.has(page.type)) r = await docs.readDocument({ buffer: page.buffer, mime: page.type, fetchImpl });
      else if (/^(text\/html|text\/plain|application\/xhtml\+xml)$/.test(page.type)) {
        const text = htmlToText(page.buffer.toString("utf8"));
        if (text.length < 40) { await markFail("no readable text"); continue; }
        r = await docs.readText({ text, url, fetchImpl });
      } else { await markFail("unsupported type " + page.type); continue; }
      const msg = await docs.recordRead({ supabase, phone, doc, r });
      if (msg === null) await markFail("reader could not tell what it is"); else out.filed.push(msg);
    } catch (e) { console.error("[links] could not read:", e.message); await markFail(e.message); }
  }
  return out;
}

module.exports = { extractUrls, isPrivateIp, guardedLookup, fetchPage, htmlToText, fileLinks, NEEDS_LOGIN };
