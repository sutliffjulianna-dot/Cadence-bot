(function () {
  "use strict";
  var root = document.getElementById("root"), toastEl = document.getElementById("toast"), state = { tab: "home", data: null, fy: "all", ft: "tax", slips: false, add: false, save: false, sv: { scope: "year", year: String(new Date().getFullYear()), month: String(new Date().getMonth() + 1) } };
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function toast(t, bad) { toastEl.textContent = t; toastEl.className = "toast" + (bad ? " bad" : ""); toastEl.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(function () { toastEl.hidden = true; }, 3200); }
  function api(method, path, body) {
    if (method === "DELETE" && body === undefined) body = {}; // the server requires JSON on every write
    return fetch("/app/api" + path, { method: method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined, credentials: "same-origin" }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) { var e = new Error(j.error || "Something went wrong."); e.status = r.status; throw e; } return j; });
    });
  }
  function usd(c) { return "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function fdate(iso) { if (!iso) return ""; var d = new Date(String(iso).slice(0, 10) + "T12:00:00"); return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }); }
  function today() { var d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
  function daysUntil(iso) { return Math.round((Date.parse(iso + "T00:00:00Z") - Date.parse(today() + "T00:00:00Z")) / 86400000); }
  function when(iso) { var n = daysUntil(iso); return n < 0 ? "overdue" : n === 0 ? "today" : n === 1 ? "tomorrow" : "in " + n + " days"; }
  var KIND = { receipt: "Receipt", invoice: "Invoice", mail: "Mail", tax: "Tax", legal: "Legal", insurance: "Insurance", bank: "Bank", license: "License", other: "Document" };
  var FOLDERS = [["tax", "Tax"], ["receipts", "Receipts"], ["mail", "Mail"], ["bank", "Bank"], ["insurance", "Insurance"], ["legal", "Legal"], ["formation", "Formation"], ["other", "Other"]];
  var DRAWER = FOLDERS.filter(function (f) { return f[0] !== "receipts"; });
  function folderName(k) { for (var i = 0; i < FOLDERS.length; i++) if (FOLDERS[i][0] === k) return FOLDERS[i][1]; return "Other"; }
  var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  function saveQuery() { var v = state.sv, q = "scope=" + encodeURIComponent(v.scope); if (v.scope !== "all") q += "&year=" + encodeURIComponent(v.year); if (v.scope === "month") q += "&month=" + encodeURIComponent(v.month); return q; }
  function saveCard() {
    var v = state.sv, ys = "", y = new Date().getFullYear(), i;
    for (i = y; i >= 2015; i--) ys += '<option value="' + i + '"' + (String(v.year) === String(i) ? " selected" : "") + ">" + i + "</option>";
    var ms = MONTHS.map(function (m, k) { return '<option value="' + (k + 1) + '"' + (String(v.month) === String(k + 1) ? " selected" : "") + ">" + m + "</option>"; }).join("");
    return '<div class="section"><div class="tile" style="text-align:left"><h2 style="margin-top:0">Save my records</h2><p class="faint">Get a copy of your filed documents: the pictures, a short description of each, and a printable statement, organized by year and month. Every time you save, we text you a notice. Your records are private to your account.</p>' +
      '<div class="filters"><label class="f">What<select data-act="svscope" aria-label="What to save"><option value="year"' + (v.scope === "year" ? " selected" : "") + '>A whole year</option><option value="month"' + (v.scope === "month" ? " selected" : "") + '>One month</option><option value="all"' + (v.scope === "all" ? " selected" : "") + '>Everything</option></select></label>' +
      (v.scope !== "all" ? '<label class="f">Year<select data-act="svyear" aria-label="Year to save">' + ys + "</select></label>" : "") +
      (v.scope === "month" ? '<label class="f">Month<select data-act="svmonth" aria-label="Month to save">' + ms + "</select></label>" : "") + "</div>" +
      '<div class="row" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px"><a class="btn" href="/app/api/export.zip?' + saveQuery() + '" download>Save to this device</a><button class="btn ghost" type="button" data-act="svtext">Text me a link</button><a class="btn ghost" href="/app/statement?' + saveQuery() + '" target="_blank" rel="noopener">Print statement</a></div>' +
      '<p class="faint" style="margin-top:8px">Text me a link works on your phone: tap it once to save to Files. Links last 15 minutes and work one time.</p></div></div>';
  }
  function yearOpts(sel, blank) { var y = new Date().getFullYear(), o = blank ? '<option value="">' + blank + "</option>" : ""; for (var i = y + 1; i >= 2015; i--) o += '<option value="' + i + '"' + (String(sel) === String(i) ? " selected" : "") + ">" + i + "</option>"; return o; }
  function folderOpts(sel) { return FOLDERS.map(function (f) { return '<option value="' + f[0] + '"' + (sel === f[0] ? " selected" : "") + ">" + f[1] + "</option>"; }).join(""); }
  function b64(file) { return new Promise(function (res, rej) { var r = new FileReader(); r.onload = function () { res(String(r.result).split(",")[1]); }; r.onerror = rej; r.readAsDataURL(file); }); }
  var PLAN = { free: "Free", filefirm: "FileFirm", pro: "FileFirm Pro" };

  /* ───── login ───── */
  function renderLogin(step, phone, note) {
    root.innerHTML = '<div class="login"><div class="box"><div class="brand">File<span>Firm</span></div>' +
      (step === "code"
        ? '<h1>Enter your code</h1><p class="faint">We texted a 6-digit code to ' + esc(phone) + '.</p><form id="f2" style="display:grid;gap:12px"><input class="code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" aria-label="6-digit code" autofocus/><button class="btn" type="submit">Log in</button></form><button class="link" id="back" type="button">Use a different number or send a new code</button>'
        : '<h1>Log in to your dashboard</h1><p class="faint">Enter the mobile number you use with FileFirm. We will text you a one-time code.</p><form id="f1" style="display:grid;gap:12px"><input name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="(770) 555-0123" aria-label="Mobile number" autofocus/><button class="btn" type="submit">Text me a code</button></form>') +
      '<p class="faint">By logging in you agree to our <a href="/terms">Terms</a> and <a href="/privacy">Privacy Policy</a>.</p><div id="m">' + (note ? '<div class="msg ok">' + esc(note) + "</div>" : "") + "</div></div></div>";
    var m = document.getElementById("m"), fail = function (e) { m.innerHTML = '<div class="msg err">' + esc(e.message) + "</div>"; };
    if (step === "code") {
      document.getElementById("back").onclick = function () { renderLogin(); };
      document.getElementById("f2").onsubmit = function (ev) { ev.preventDefault(); var b = ev.target.querySelector("button"); b.disabled = true;
        api("POST", "/verify", { phone: phone, code: ev.target.code.value }).then(load).catch(function (e) { b.disabled = false; fail(e); }); };
    } else {
      document.getElementById("f1").onsubmit = function (ev) { ev.preventDefault(); var b = ev.target.querySelector("button"); b.disabled = true;
        var p = ev.target.phone.value; api("POST", "/request-code", { phone: p }).then(function () { renderLogin("code", p, "If that number is a FileFirm member, a code is on its way."); }).catch(function (e) { b.disabled = false; fail(e); }); };
    }
  }

  /* ───── dashboard ───── */
  function dlRow(d) {
    var over = d.status === "open" && daysUntil(d.due_date) < 0;
    var right = d.status === "pending"
      ? '<button class="btn small" data-act="dl" data-st="open" data-id="' + d.id + '">Yes, remind me</button> <button class="btn ghost small" data-act="dl" data-st="dismissed" data-id="' + d.id + '">No</button>'
      : d.status === "done" ? '<button class="link" data-act="dl" data-st="open" data-id="' + d.id + '">Undo</button>'
      : '<button class="btn ghost small" data-act="dl" data-st="done" data-id="' + d.id + '">Mark done</button>';
    return '<div class="row"><div class="main"><strong class="wrap">' + esc(d.title) + "</strong><span class=\"faint\">" + fdate(d.due_date) + (d.amount_cents != null ? " · " + usd(d.amount_cents) : "") + "</span></div><div>" +
      (d.status === "pending" ? '<span class="pill warn">Remind you?</span> ' : d.status === "done" ? '<span class="pill ok">Done</span> ' : '<span class="pill ' + (over ? "bad" : daysUntil(d.due_date) <= 7 ? "warn" : "") + '">' + when(d.due_date) + "</span> ") + right + "</div></div>";
  }
  function greet() { var h = new Date().getHours(); return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening"; }
  function paid(d) { return !d.access || d.access.paid; }
  function planCard(d) {
    var m = d.member;
    if (!paid(d)) return '<div class="section"><div class="tile" style="text-align:left"><h2 style="margin-top:0">Unlock filing with FileFirm</h2><p class="faint">$29/month. Text a photo or a link and it is read and filed. Records by year and folder, and due dates become reminders. Cancel any time.</p><button class="btn" data-act="subscribe" type="button">Subscribe</button></div></div>';
    if (m.plan_source === "comp") return '<div class="section"><p class="faint">You are a founding member, so FileFirm is free for you.</p></div>';
    return '<div class="section"><p class="faint">Your plan is active. <button class="link" data-act="portal" type="button">Manage billing</button></p></div>';
  }
  var STEPS = [["Choose your business type", "LLC, corporation or sole proprietor. The type decides your taxes and paperwork."], ["Register with your state", "File the formation papers with the Secretary of State and pay the fee."], ["Name a registered agent", "Someone with a physical address in your state who receives legal mail for you."], ["Get your EIN", "A free tax ID from the IRS. It takes about 10 minutes online."], ["Write your operating agreement", "A short document saying how the business is run, even for a one-person LLC."], ["Open a business bank account", "Keep business money separate from personal money from day one."]];
  function formationView(d) {
    var m = d.member, g = d.guide, docs = d.documents.filter(function (x) { return x.folder === "formation"; }), help = !!d.support;
    var inside = docs.length ? docs.map(function (x) { var nm = x.title || x.vendor || KIND[x.doc_type || x.category] || "Document"; return '<li><a href="' + (x.link ? esc(x.link) : "/app/api/documents/" + x.id + "/file") + '" target="_blank" rel="noopener' + (x.link ? " noreferrer" : "") + '">' + esc(nm) + '</a><span class="faint">' + fdate(x.doc_date || x.created_at) + "</span></li>"; }).join("") : '<li class="faint">Nothing here yet. Your articles of organization, EIN letter, operating agreement and registered agent paperwork will live here.</li>';
    var cover = '<div class="fcover"><div class="fc-top"><span class="eyebrow v2">REGISTRATION PACKET</span><h2>' + esc(m.business_name || "Your business") + '</h2><p>' + esc(m.state || "State not set yet") + (m.entity_type ? " · " + esc(m.entity_type) : "") + '</p></div><div class="fc-in"><h3>Inside this folder</h3><ul>' + inside + '</ul><button class="btn ghost small" data-act="tofolder" type="button">' + (paid(d) ? "Add a document" : "Open Records") + "</button></div></div>";
    var steps = '<div class="card"><h2 class="h2s">How getting set up works</h2><ol class="fsteps">' + STEPS.map(function (x) { return "<li><strong>" + x[0] + '</strong><span class="faint">' + x[1] + "</span></li>"; }).join("") + '</ol><p class="faint">These are the usual steps. Which ones you need depends on your state and business type.</p></div>';
    var glance = g ? '<div class="card"><h2 class="h2s">' + esc(g.name) + ' at a glance</h2><div class="gl"><div><span class="faint">Annual report</span><strong>' + esc(g.deadline || "Check the guide") + '</strong></div><div><span class="faint">State fee</span><strong>' + esc(g.fee || "Check the guide") + "</strong></div></div>" + (g.portalUrl ? '<p><a href="' + esc(g.portalUrl) + '" target="_blank" rel="noopener noreferrer">Open the ' + esc(g.name) + ' filing site</a> · ' : "<p>") + '<a href="/guides/' + esc(g.slug) + '" target="_blank" rel="noopener">Read the ' + esc(g.name) + ' guide</a></p><p class="faint">Dates and fees come from the state and can change. Confirm on the state site before you file.</p></div>' : '<div class="card"><h2 class="h2s">Your state at a glance</h2><p class="faint">Tell Cadence which state your business is in and its deadline and fee will show here. Browse all states in the <a href="/guides" target="_blank" rel="noopener">state guides</a>.</p></div>';
    var offer = '<div class="offer"><h2>We can file your business for you</h2><p>Not registered yet, or not sure what you need? Tell us and we will text you the price and exactly what we need from you before we do anything. You approve it first.</p>' +
      (help ? '<div class="actions"><button class="btn" data-act="fm" data-kind="file" type="button">Ask us to file</button><button class="btn ghost light" data-act="fm" data-kind="help" type="button">I will file it myself, help me</button></div>' : '<div class="actions"><a class="btn" href="mailto:hello@getfilefirm.com?subject=Help%20with%20filing%20my%20business">Email us</a></div>') +
      '<p class="faint">FileFirm is not a law firm and does not give legal advice.</p></div>';
    return '<header class="phead"><div><p class="eyebrow">Your registration packet</p><h1>Formation</h1></div></header><div class="fgrid">' + cover + '<div class="fside">' + glance + steps + "</div></div>" + offer;
  }
  function view() {
    var d = state.data, m = d.member, dls = d.deadlines, open = dls.filter(function (x) { return x.status === "open"; }), pend = dls.filter(function (x) { return x.status === "pending"; }), done = dls.filter(function (x) { return x.status === "done"; });
    var next = open[0], name = m.first_name || "there";
    var tabs = [["home", "Home"], ["deadlines", "Deadlines", open.length + pend.length], ["records", "Records", d.documents.length], ["formation", "Formation"], ["tax", "Tax payments", d.tax_payments.filter(function (t) { return t.status === "due"; }).length]].concat(d.support ? [["help", "Help"]] : []);
    var body = "";
    if (state.tab === "home") {
      var nRc = d.documents.filter(function (x) { return (x.folder || "other") === "receipts"; }).length, nPp = d.documents.length - nRc;
      var hero = next
        ? '<div class="hero"><p class="eyebrow v">NEXT UP · ' + esc(when(next.due_date).toUpperCase()) + '</p><h2>' + esc(next.title) + '</h2><p class="sub">Due ' + fdate(next.due_date) + (next.amount_cents != null ? " · " + usd(next.amount_cents) : "") + '</p><div class="actions"><button class="btn" data-act="dl" data-st="done" data-id="' + next.id + '" type="button">Mark as done</button><button class="btn ghost" data-act="tab" data-tab="deadlines" type="button">See all deadlines</button></div></div>'
        : '<div class="hero"><p class="eyebrow v">ALL CLEAR</p><h2>Nothing due right now</h2><p class="sub">Text Cadence a photo of a bill or a notice, and its due date lands here.</p></div>';
      var upc = open.slice(0, 4).map(function (x) {
        var dt = new Date(String(x.due_date).slice(0, 10) + "T12:00:00"), n = daysUntil(x.due_date);
        return '<div class="up"><div class="dt"><b>' + String(dt.getDate()).padStart(2, "0") + "</b><span>" + MONTHS[dt.getMonth()].slice(0, 3).toUpperCase() + '</span></div><div class="main"><strong class="wrap">' + esc(x.title) + '</strong><span class="faint">' + (x.amount_cents != null ? usd(x.amount_cents) : "Reminder set") + '</span></div><span class="pill ' + (n < 0 ? "bad" : n <= 7 ? "warn" : "") + '">' + when(x.due_date) + "</span></div>";
      }).join("");
      var wk = Date.now() - 7 * 86400000, rec = d.documents.filter(function (x) { return Date.parse(x.created_at) >= wk; }).slice(0, 6);
      var recent = rec.length ? '<div class="recent"><h2 class="h2s">Filed in the last 7 days</h2><div class="chips">' + rec.map(function (x) { return '<button class="chip" data-act="tab" data-tab="records" type="button">' + esc(x.title || x.vendor || KIND[x.doc_type || x.category] || "Document") + '<span class="faint"> · ' + esc(folderName(x.folder)) + "</span></button>"; }).join("") + "</div></div>" : "";
      body = '<header class="phead"><div><p class="eyebrow">' + esc(m.business_name || "Your business") + (m.state ? " · " + esc(m.state) : "") + " · " + esc(PLAN[m.plan] || "Free") + ' plan</p><h1>' + esc(greet()) + ', ' + esc(name) + "</h1></div></header>" +
        (pend.length ? '<h2 class="h2s">Waiting on you</h2><div class="list card">' + pend.map(dlRow).join("") + "</div>" : "") +
        '<div class="herorow">' + hero + '<div class="filecard"><p class="eyebrow v">FILE SOMETHING</p><h2>Text it to Cadence</h2><p>' + (paid(d) ? "Text a photo of a receipt, bill or piece of mail, or text a link, and it is filed here automatically." : "Filing photos and links is part of FileFirm. Your reminders stay free.") + '</p><p class="faint">Text (770) 343-3911</p></div></div>' +
        '<div class="duo"><div class="card"><h2 class="h2s">Coming up</h2>' + (upc || '<div class="empty">Nothing coming up.</div>') + '</div><div><h2 class="h2s">Your files</h2><div class="ftiles"><button class="ftile" data-act="tab" data-tab="records" type="button"><svg viewBox="0 0 180 84" aria-hidden="true"><rect x="52" y="8" width="26" height="40" rx="2" fill="#fff" stroke="#D3DAEC" transform="rotate(-8 65 28)"/><rect x="84" y="4" width="26" height="44" rx="2" fill="#fff" stroke="#D3DAEC"/><rect x="112" y="10" width="26" height="38" rx="2" fill="#fff" stroke="#D3DAEC" transform="rotate(9 125 29)"/><path d="M34 40h112l-10 38H44z" fill="#4F6BD8"/><rect x="30" y="34" width="120" height="12" rx="3" fill="#8FA3EE"/></svg><strong>Receipts</strong><span class="faint">' + nRc + " kept</span></button>" +
        '<button class="ftile" data-act="tab" data-tab="records" type="button"><svg viewBox="0 0 180 84" aria-hidden="true"><path d="M30 20a4 4 0 014-4h30l8 8h74a4 4 0 014 4v46a4 4 0 01-4 4H34a4 4 0 01-4-4z" fill="#BFCDF2"/><rect x="40" y="30" width="100" height="46" rx="3" fill="#fff"/><path d="M30 38a4 4 0 014-4h112a4 4 0 014 4v40a4 4 0 01-4 4H34a4 4 0 01-4-4z" fill="#D6DFF8"/></svg><strong>Mail and papers</strong><span class="faint">' + nPp + " kept</span></button>" +
        '<button class="ftile" data-act="tab" data-tab="formation" type="button"><svg viewBox="0 0 180 84" aria-hidden="true"><path d="M30 20a4 4 0 014-4h30l8 8h74a4 4 0 014 4v46a4 4 0 01-4 4H34a4 4 0 01-4-4z" fill="#14185A"/><rect x="40" y="30" width="100" height="46" rx="3" fill="#fff"/><path d="M30 38a4 4 0 014-4h112a4 4 0 014 4v40a4 4 0 01-4 4H34a4 4 0 01-4-4z" fill="#5B3FD0"/><rect x="60" y="52" width="60" height="5" rx="2" fill="#fff" opacity=".8"/></svg><strong>Formation</strong><span class="faint">' + d.documents.filter(function (x) { return x.folder === "formation"; }).length + " in your packet</span></button></div></div></div>" +
        '<div class="shotcard"><div class="bub"><span class="pill">Coming soon</span><strong>Text Cadence a screenshot</strong><p>Got a confusing letter, error or notice on your screen? Soon you will be able to text a screenshot and get a plain-English explanation of what it means and what to do next.</p></div></div>' + recent +
        planCard(d);
    } else if (state.tab === "formation") {
      body = formationView(d);
    } else if (state.tab === "help") {
      var msgs = d.support || [];
      body = '<header class="phead"><h1>Help</h1></header>' + "<p class=\"faint\">Ask us anything about FileFirm or your filings. Julianna answers personally, usually within one business day, and her reply is texted to you and shown here. You can also text SUPPORT to (770) 343-3911.</p>" +
        '<div class="list">' + (msgs.length ? msgs.map(function (x) { return '<div class="row"><div><b>' + (x.direction === "in" ? "You" : "FileFirm") + '</b> <span class="faint">' + esc(fdate(x.created_at)) + '</span><div style="white-space:pre-wrap">' + esc(x.body) + "</div></div></div>"; }).join("") : '<div class="empty">No messages yet.</div>') + "</div>" +
        '<form class="add" id="ask" style="flex-direction:column;align-items:stretch"><textarea name="body" rows="4" maxlength="1000" placeholder="Type your question" aria-label="Your question" style="width:100%;padding:10px;border:1px solid #C9D3E0;border-radius:10px;font:inherit"></textarea><button class="btn" type="submit" style="align-self:flex-start">Send</button></form>';
    } else if (state.tab === "deadlines") {
      body = '<header class="phead"><h1>Deadlines</h1></header>' + "<p class=\"faint\">I text you 30, 7 and 1 day before each one.</p>" +
        (pend.length || open.length ? '<div class="list">' + pend.concat(open).map(dlRow).join("") + "</div>" : '<div class="empty">No deadlines yet. Add one below, or text me a photo of a bill.</div>') +
        '<form class="add" id="add"><input name="title" placeholder="e.g. Pay credit card" maxlength="120" aria-label="Title"/><input name="due_date" type="date" aria-label="Due date"/><input name="amount_dollars" placeholder="$ amount" inputmode="decimal" aria-label="Amount"/><button class="btn" type="submit">Add</button></form>' +
        (done.length ? '<div class="section"><h2>Done</h2><div class="list">' + done.map(dlRow).join("") + "</div></div>" : "");
    } else if (state.tab === "records") {
      var inYear = function (x) { return state.fy === "all" || String(x.tax_year || "none") === state.fy; };
      var years = {}; d.documents.forEach(function (x) { years[x.tax_year || "none"] = 1; });
      var yk = Object.keys(years).sort(function (p, q) { return p === "none" ? 1 : q === "none" ? -1 : q - p; });
      var rcpts = d.documents.filter(function (x) { return (x.folder || "other") === "receipts" && inYear(x); });
      var drawerCount = function (k) { return d.documents.filter(function (x) { return (x.folder || "other") === k && inYear(x); }).length; };
      if (!DRAWER.some(function (f) { return f[0] === state.ft; })) state.ft = "tax";
      var tabDocs = d.documents.filter(function (x) { return (x.folder || "other") === state.ft && inYear(x); });
      var groups = {}; tabDocs.forEach(function (x) { (groups[x.tax_year || "none"] = groups[x.tax_year || "none"] || []).push(x); });
      var slipRot = [-2, 1.5, -1, 2, -1.5, 1];
      var slips = rcpts.slice(0, 6).map(function (x, i) {
        var nm = x.vendor || x.title || "Receipt", href = x.link ? esc(x.link) : "/app/api/documents/" + x.id + "/file";
        return '<a class="slip" style="transform:rotate(' + slipRot[i % 6] + 'deg)" href="' + href + '" target="_blank" rel="noopener' + (x.link ? " noreferrer" : "") + '"><span class="tag">' + esc((x.doc_type || x.category || "receipt").toUpperCase()) + '</span><strong class="wrap">' + esc(nm) + '</strong><span class="faint">' + fdate(x.doc_date || x.created_at) + '</span><span class="amt">' + (x.amount_cents != null ? usd(x.amount_cents) : "") + "</span></a>";
      }).join("");
      var shoebox = '<svg viewBox="0 0 380 300" role="img" aria-label="A shoebox of receipts"><ellipse cx="190" cy="278" rx="165" ry="12" fill="#0B2240" opacity=".08"/><g transform="rotate(-7 110 120)"><rect x="82" y="40" width="64" height="120" rx="3" fill="#fff" stroke="#DAE0F0"/><rect x="92" y="54" width="44" height="5" rx="2" fill="#CBD3E8"/><rect x="92" y="66" width="30" height="5" rx="2" fill="#E3E8F4"/></g><g transform="rotate(4 190 110)"><rect x="160" y="22" width="64" height="140" rx="3" fill="#fff" stroke="#DAE0F0"/><rect x="170" y="36" width="44" height="5" rx="2" fill="#CBD3E8"/><rect x="170" y="48" width="34" height="5" rx="2" fill="#E3E8F4"/><rect x="170" y="60" width="40" height="5" rx="2" fill="#E3E8F4"/></g><g transform="rotate(11 268 120)"><rect x="236" y="46" width="64" height="116" rx="3" fill="#fff" stroke="#DAE0F0"/><rect x="246" y="60" width="44" height="5" rx="2" fill="#CBD3E8"/></g><path d="M44 152h292l-14 116a8 8 0 01-8 7H66a8 8 0 01-8-7z" fill="#4F6BD8"/><path d="M44 152h292l-3 24H47z" fill="#3F57B8" opacity=".55"/><rect x="30" y="138" width="320" height="26" rx="6" fill="#8FA3EE"/><rect x="112" y="196" width="156" height="58" rx="5" fill="#fff"/><text x="190" y="221" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-size="20" font-weight="700" fill="#0B2240">Receipts</text><text x="190" y="243" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-size="13" fill="#5A6A80">' + rcpts.length + (rcpts.length === 1 ? " slip" : " slips") + "</text></svg>";
      var docCard = function (x) {
        var name = x.title || x.vendor || KIND[x.doc_type || x.category] || "Document";
        return '<div class="doc"><strong class="wrap">' + esc(name) + (x.needs_review ? ' <span class="pill warn">Review</span>' : "") + '</strong><span class="faint">' + esc(folderName(x.folder)) + (x.vendor && x.vendor !== name ? " · " + esc(x.vendor) : "") + " · " + fdate(x.doc_date || x.created_at) + (x.amount_cents != null ? " · " + usd(x.amount_cents) : "") + "</span>" +
          (x.summary ? '<span class="faint wrap">' + esc(x.summary) + "</span>" : "") + (x.due_date ? '<span class="faint">Due ' + fdate(x.due_date) + "</span>" : "") +
          '<div class="mini"><select data-act="dyear" data-id="' + x.id + '" aria-label="Tax year of ' + esc(name) + '">' + yearOpts(x.tax_year, "No year") + '</select><select data-act="dfolder" data-id="' + x.id + '" aria-label="Folder of ' + esc(name) + '">' + folderOpts(x.folder || "other") + "</select></div><div>" +
          (x.link ? '<a href="' + esc(x.link) + '" target="_blank" rel="noopener noreferrer">Open link</a>' : '<a href="/app/api/documents/' + x.id + '/file" target="_blank" rel="noopener">View</a>') + ' · <button class="link" data-act="ddel" data-id="' + x.id + '">Delete</button></div></div>';
      };
      body = '<header class="phead"><div><p class="eyebrow">Everything Cadence has filed for you</p><h1>Records</h1></div><div class="hbtns"><label class="f">Year<select data-act="fy" aria-label="Filter by year"><option value="all">All years</option>' + yk.map(function (k) { return '<option value="' + k + '"' + (state.fy === k ? " selected" : "") + ">" + (k === "none" ? "No year" : k) + "</option>"; }).join("") + '</select></label>' + (paid(d) ? '<button class="btn" data-act="addtoggle" type="button">' + (state.add ? "Close" : "Add records") + "</button>" : "") + (d.documents.length ? '<button class="btn ghost" data-act="savetoggle" type="button">' + (state.save ? "Close" : "Save my records") + "</button>" : "") + '</div></header><p class="faint lead">Keep receipts, tax papers and anything else you need to hold on to. Many people keep tax records for at least three years; ask your tax professional how long to keep yours.</p>' +
        (!paid(d) ? '<div class="empty">Uploading records is part of FileFirm ($29/month). <button class="link" data-act="subscribe" type="button">Subscribe to unlock it</button>. You can still see everything you have, and your deadlines stay free.</div>' : !state.add ? "" : '<form class="upload" id="up"><div><label class="f">Choose files<input name="files" type="file" multiple accept="image/*,application/pdf" aria-label="Files to add"/></label><span class="faint">Photos or PDFs, up to 10 MB each.</span></div>' +
        '<label class="f">Tax year<select name="tax_year">' + yearOpts("", "No year") + '</select></label><label class="f">Folder<select name="folder">' + folderOpts("tax") + '</select></label><button class="btn" type="submit">Add to my records</button></form>') +
        (d.documents.length && state.save ? saveCard() : "") +
        '<section class="shoebox" aria-label="Receipts"><div class="sb-art">' + shoebox + '</div><div class="sb-slips"><div class="sb-head"><h2>' + (rcpts.length ? "Latest slips" : "Receipts") + "</h2>" + (rcpts.length > 0 ? '<button class="link" data-act="slips" type="button">' + (state.slips ? "Hide list" : "See all " + rcpts.length) + "</button>" : "") + "</div>" +
        (rcpts.length ? '<div class="slips">' + slips + "</div>" : '<p class="faint">No receipts yet. Text a photo of a receipt to Cadence, or add one above, and it lands in the box.</p>') + "</div></section>" +
        (state.slips && rcpts.length ? '<div class="docs sb-all">' + rcpts.map(docCard).join("") + "</div>" : "") +
        '<section class="drawer"><div class="sb-head"><h2>Mail and papers</h2><span class="faint">Pick a tab to open it</span></div><div class="ftabs" role="tablist" aria-label="Folder tabs">' +
        DRAWER.map(function (f) { var n = drawerCount(f[0]); return '<button class="ftab" role="tab" data-act="ft" data-ft="' + f[0] + '" aria-selected="' + (state.ft === f[0]) + '">' + f[1] + (n ? ' <span class="c">' + n + "</span>" : "") + "</button>"; }).join("") + '</div><div class="fpanel" role="tabpanel">' +
        (tabDocs.length ? Object.keys(groups).sort(function (p, q) { return p === "none" ? 1 : q === "none" ? -1 : q - p; }).map(function (k) {
          return '<div class="yr"><h3>' + (k === "none" ? "No year" : k) + '</h3><div class="docs">' + groups[k].map(docCard).join("") + "</div></div>";
        }).join("") : '<div class="empty">' + (d.documents.length ? "Nothing in " + folderName(state.ft) + " yet." : "Nothing here yet. Add old receipts and tax papers above, or text a photo or link to Cadence.") + "</div>") + "</div></section>";
    } else {
      var tp = d.tax_payments, proofDocs = d.documents.filter(function (x) { return !x.link; });
      var where = { federal: 'Check your <a href="https://www.irs.gov/payments/view-your-tax-account" target="_blank" rel="noopener noreferrer">IRS Online Account</a> (about two business days after paying) or your bank statement.', state: "Check your state revenue department's website or your bank statement.", local: "Check with your city or county tax office or your bank statement.", other: "Check your bank statement or the agency you paid." };
      body = '<header class="phead"><h1>Tax payments</h1></header>' + "<p class=\"faint\">FileFirm keeps your proof in one place. Only you can confirm a payment with the IRS or your state, so the last step is yours.</p>" +
        (tp.length ? '<div class="list">' + tp.map(function (t) {
          var pill = t.status === "verified" ? '<span class="pill ok">Verified by you ' + fdate(t.verified_on) + "</span>" : t.status === "paid" ? '<span class="pill warn">Paid, not yet verified</span>' : '<span class="pill">' + (t.due_date ? "Due " + fdate(t.due_date) : "Due") + "</span>";
          var proof = '<select data-act="tproof" data-id="' + t.id + '" aria-label="Proof for ' + esc(t.title) + '"><option value="">No proof attached</option>' + proofDocs.map(function (x) { return '<option value="' + x.id + '"' + (x.id === t.proof_document_id ? " selected" : "") + ">" + esc(x.title || x.vendor || "Record " + x.id) + "</option>"; }).join("") + "</select>";
          return '<div class="row" style="align-items:flex-start"><div class="main"><strong class="wrap">' + esc(t.title) + "</strong><span class=\"faint\">" + esc(t.jurisdiction) + (t.tax_year ? " · " + t.tax_year : "") + (t.amount_cents != null ? " · " + usd(t.amount_cents) : "") + (t.paid_on ? " · paid " + fdate(t.paid_on) : "") + "</span>" +
            (t.status === "paid" ? '<span class="faint" style="display:block">' + where[t.jurisdiction] + "</span>" : "") + '<div class="mini">' + proof + "</div></div><div style=\"text-align:right;display:grid;gap:6px;justify-items:end\">" + pill +
            (t.status === "due" ? '<button class="btn small" data-act="tst" data-st="paid" data-id="' + t.id + '">Mark paid</button>' : t.status === "paid" ? '<button class="btn small" data-act="tst" data-st="verified" data-id="' + t.id + '">I checked it in my account</button>' : "") +
            (t.status !== "due" ? '<button class="link" data-act="tst" data-st="due" data-id="' + t.id + '">Undo</button>' : "") + ' <button class="link" data-act="tdel" data-id="' + t.id + '">Delete</button></div></div>';
        }).join("") + "</div>" : '<div class="empty">No tax payments yet. Add the ones you owe or have made.</div>') +
        '<form class="add tax" id="addtax"><input name="title" placeholder="e.g. 2026 Q4 estimated tax" maxlength="120" aria-label="Name"/><select name="jurisdiction" aria-label="Who"><option value="federal">Federal</option><option value="state">State</option><option value="local">Local</option><option value="other">Other</option></select><select name="tax_year" aria-label="Tax year">' + yearOpts(new Date().getFullYear(), "No year") + '</select><input name="due_date" type="date" aria-label="Due date"/><input name="amount_dollars" placeholder="$ amount" inputmode="decimal" aria-label="Amount"/><button class="btn" type="submit">Add</button></form>';
    }
    var ICON = {"home": "<path d=\"M3 11l9-7 9 7v9a1 1 0 01-1 1h-5v-6h-6v6H4a1 1 0 01-1-1z\"/>", "deadlines": "<rect x=\"3\" y=\"5\" width=\"18\" height=\"16\" rx=\"2\"/><path d=\"M3 10h18M8 3v4M16 3v4\"/>", "records": "<path d=\"M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2z\"/>", "tax": "<circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M12 7v10M9.5 9.5c0-1 1-1.5 2.5-1.5s2.5.7 2.5 1.8c0 2.3-5 1.2-5 3.6 0 1.1 1.1 1.8 2.5 1.8s2.5-.5 2.5-1.5\"/>", "formation": "<path d=\"M5 21V8l7-5 7 5v13\"/><path d=\"M9 21v-6h6v6M9 10h6\"/>", "help": "<path d=\"M4 5h16v11H9l-5 4z\"/>"};
    var who = m.first_name || m.phone, planNote = m.plan_source === "comp" ? "Founding member" : (PLAN[m.plan] || "Free") + " plan";
    root.innerHTML = '<div class="shell"><aside class="rail"><div class="brand">File<span>Firm</span></div><nav class="nav" role="tablist" aria-label="Main">' +
      tabs.map(function (t) { return '<button class="navb" role="tab" data-act="tab" data-tab="' + t[0] + '" aria-selected="' + (state.tab === t[0]) + '"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICON[t[0]] || "") + "</svg><span>" + t[1] + "</span>" + (t[2] ? '<span class="n">' + t[2] + "</span>" : "") + "</button>"; }).join("") +
      '</nav><div class="rfoot"><div class="plan"><strong>' + esc(planNote) + "</strong>" + esc(who) + '</div><button class="rlogout" data-act="logout" type="button">Log out</button></div></aside><main class="content">' + body + "<button class=\"mlogout\" data-act=\"logout\" type=\"button\">Log out</button></main></div>";
    var up = document.getElementById("up");
    if (up) up.onsubmit = async function (ev) {
      ev.preventDefault(); var f = ev.target, files = Array.prototype.slice.call(f.files.files), btn = f.querySelector("button");
      if (!files.length) return toast("Choose a file first.", true);
      btn.disabled = true; var ok = 0;
      for (var i = 0; i < files.length; i++) {
        var file = files[i]; toast("Adding " + (i + 1) + " of " + files.length + "…");
        if (file.size > 10 * 1024 * 1024) { toast(file.name + " is over 10 MB.", true); continue; }
        try { await api("POST", "/documents", { filename: file.name, type: file.type, data: await b64(file), tax_year: f.tax_year.value, folder: f.folder.value }); ok++; }
        catch (e) { toast(file.name + ": " + e.message, true); await new Promise(function (r) { setTimeout(r, 1800); }); }
      }
      if (ok) toast("Added " + ok + (ok === 1 ? " file." : " files.")); await load();
    };
    var ask = document.getElementById("ask");
    if (ask) ask.onsubmit = function (ev) { ev.preventDefault(); var f = ev.target, btn = f.querySelector("button"); btn.disabled = true;
      api("POST", "/support", { body: f.body.value }).then(function (j) { state.data.support = j.thread; toast("Sent. We'll text you back."); view(); }).catch(function (e) { btn.disabled = false; toast(e.message, true); }); };
    var addtax = document.getElementById("addtax");
    if (addtax) addtax.onsubmit = function (ev) { ev.preventDefault(); var f = ev.target;
      api("POST", "/tax-payments", { title: f.title.value, jurisdiction: f.jurisdiction.value, tax_year: f.tax_year.value, due_date: f.due_date.value, amount_dollars: f.amount_dollars.value }).then(function () { toast("Added."); return load(); }).catch(function (e) { toast(e.message, true); }); };
    var add = document.getElementById("add");
    if (add) add.onsubmit = function (ev) { ev.preventDefault(); var f = ev.target;
      api("POST", "/deadlines", { title: f.title.value, due_date: f.due_date.value, amount_dollars: f.amount_dollars.value }).then(function () { toast("Added."); return load(); }).catch(function (e) { toast(e.message, true); }); };
  }
  document.addEventListener("click", function (ev) {
    var el = ev.target.closest("[data-act]"); if (!el) return; var a = el.dataset.act;
    if (a === "tab") { state.tab = el.dataset.tab; view(); }
    else if (a === "ft") { state.ft = el.dataset.ft; view(); }
    else if (a === "slips") { state.slips = !state.slips; view(); }
    else if (a === "addtoggle") { state.add = !state.add; view(); }
    else if (a === "savetoggle") { state.save = !state.save; view(); }
    else if (a === "tofolder") { state.tab = "records"; state.ft = "formation"; state.add = paid(state.data); view(); }
    else if (a === "fm") { el.disabled = true; var txt = el.dataset.kind === "file" ? "FORMATION REQUEST: I would like FileFirm to file my business for me. Please text me the price and what you need from me." : "FORMATION HELP: I want to file my business myself. Please walk me through what I need."; api("POST", "/support", { body: txt }).then(function (j) { state.data.support = j.thread; toast("Sent. We will text you back."); view(); }).catch(function (e) { el.disabled = false; toast(e.message, true); }); }
    else if (a === "subscribe" || a === "portal") { el.disabled = true; api("POST", a === "subscribe" ? "/billing/checkout" : "/billing/portal", a === "subscribe" ? { plan: "filefirm" } : {}).then(function (j) { location.href = j.url; }).catch(function (e) { el.disabled = false; toast(e.message, true); }); }
    else if (a === "logout") { api("POST", "/logout", {}).then(function () { state.data = null; renderLogin(); }); }
    else if (a === "ddel") { if (confirm("Delete this record? This can't be undone.")) api("DELETE", "/documents/" + el.dataset.id).then(function () { toast("Deleted."); return load(); }).catch(function (e) { toast(e.message, true); }); }
    else if (a === "tdel") { if (confirm("Delete this tax payment?")) api("DELETE", "/tax-payments/" + el.dataset.id).then(function () { return load(); }).catch(function (e) { toast(e.message, true); }); }
    else if (a === "tst") { api("PATCH", "/tax-payments/" + el.dataset.id, { status: el.dataset.st }).then(function () { return load(); }).catch(function (e) { toast(e.message, true); }); }
    else if (a === "svtext") { el.disabled = true; var v = state.sv; api("POST", "/export/text-link", { scope: v.scope, year: v.year, month: v.month }).then(function () { el.disabled = false; toast("Sent. Check your texts for the link."); }).catch(function (e) { el.disabled = false; toast(e.message, true); }); }
    else if (a === "dl") { api("PATCH", "/deadlines/" + el.dataset.id, { status: el.dataset.st }).then(function () { return load(); }).catch(function (e) { toast(e.message, true); }); }
  });
  document.addEventListener("change", function (ev) {
    var el = ev.target.closest("select[data-act]"); if (!el) return; var a = el.dataset.act, id = el.dataset.id;
    var done = function () { return load(); }, bad = function (e) { toast(e.message, true); load(); };
    if (a === "svscope") { state.sv.scope = el.value; view(); }
    else if (a === "svyear") { state.sv.year = el.value; view(); }
    else if (a === "svmonth") { state.sv.month = el.value; view(); }
    else if (a === "fy") { state.fy = el.value; view(); }
    else if (a === "ff") { state.ff = el.value; view(); }
    else if (a === "dyear") api("PATCH", "/documents/" + id, { tax_year: el.value }).then(done).catch(bad);
    else if (a === "dfolder") api("PATCH", "/documents/" + id, { folder: el.value }).then(done).catch(bad);
    else if (a === "tproof") api("PATCH", "/tax-payments/" + id, { proof_document_id: el.value === "" ? null : Number(el.value) }).then(function () { toast("Saved."); return load(); }).catch(bad);
  });
  function load() {
    return api("GET", "/me").then(function (d) { state.data = d; view(); }).catch(function (e) { if (e.status === 401) renderLogin(); else root.innerHTML = '<p class="loading">' + esc(e.message) + "</p>"; });
  }
  load();
})();
