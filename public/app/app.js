(function () {
  "use strict";
  var root = document.getElementById("root"), toastEl = document.getElementById("toast"), state = { tab: "home", data: null, fy: "all", ff: "all", sv: { scope: "year", year: String(new Date().getFullYear()), month: String(new Date().getMonth() + 1) } };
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
  var FOLDERS = [["tax", "Tax"], ["receipts", "Receipts"], ["mail", "Mail"], ["bank", "Bank"], ["insurance", "Insurance"], ["legal", "Legal"], ["other", "Other"]];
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
  function paid(d) { return !d.access || d.access.paid; }
  function planCard(d) {
    var m = d.member;
    if (!paid(d)) return '<div class="section"><div class="tile" style="text-align:left"><h2 style="margin-top:0">Unlock filing with FileFirm</h2><p class="faint">$29/month. Text a photo or a link and it is read and filed. Records by year and folder, and due dates become reminders. Cancel any time.</p><button class="btn" data-act="subscribe" type="button">Subscribe</button></div></div>';
    if (m.plan_source === "comp") return '<div class="section"><p class="faint">You are a founding member, so FileFirm is free for you.</p></div>';
    return '<div class="section"><p class="faint">Your plan is active. <button class="link" data-act="portal" type="button">Manage billing</button></p></div>';
  }
  function view() {
    var d = state.data, m = d.member, dls = d.deadlines, open = dls.filter(function (x) { return x.status === "open"; }), pend = dls.filter(function (x) { return x.status === "pending"; }), done = dls.filter(function (x) { return x.status === "done"; });
    var next = open[0], name = m.first_name || "there";
    var tabs = [["home", "Home"], ["deadlines", "Deadlines", open.length + pend.length], ["records", "Records", d.documents.length], ["tax", "Tax payments", d.tax_payments.filter(function (t) { return t.status === "due"; }).length]].concat(d.support ? [["help", "Help"]] : []);
    var body = "";
    if (state.tab === "home") {
      body = "<h1>Hi, " + esc(name) + "</h1><p class=\"faint\">" + esc(m.business_name || "Your business") + (m.state ? " · " + esc(m.state) : "") + " · " + esc(PLAN[m.plan] || "Free") + " plan</p>" +
        '<div class="tiles"><div class="tile"><b>' + open.length + "</b><span>Open deadlines</span></div><div class=\"tile\"><b>" + (next ? when(next.due_date) : "–") + "</b><span>" + (next ? "Next: " + esc(next.title) : "Nothing coming up") + '</span></div><div class="tile"><b>' + d.documents.length + "</b><span>Records kept</span></div></div>" +
        (pend.length ? '<h2>Waiting on you</h2><div class="list">' + pend.map(dlRow).join("") + "</div>" : "") +
        planCard(d) + '<div class="section"><h2>File something</h2><p class="faint">' + (paid(d) ? "Text a photo of a receipt, bill or piece of mail to Cadence, or text a link, and it is filed here automatically." : "Filing photos and links is part of FileFirm. Your reminders stay free.") + "</p></div>";
    } else if (state.tab === "help") {
      var msgs = d.support || [];
      body = "<h2>Help</h2><p class=\"faint\">Ask us anything about FileFirm or your filings. Julianna answers personally, usually within one business day, and her reply is texted to you and shown here. You can also text SUPPORT to (770) 343-3911.</p>" +
        '<div class="list">' + (msgs.length ? msgs.map(function (x) { return '<div class="row"><div><b>' + (x.direction === "in" ? "You" : "FileFirm") + '</b> <span class="faint">' + esc(fdate(x.created_at)) + '</span><div style="white-space:pre-wrap">' + esc(x.body) + "</div></div></div>"; }).join("") : '<div class="empty">No messages yet.</div>') + "</div>" +
        '<form class="add" id="ask" style="flex-direction:column;align-items:stretch"><textarea name="body" rows="4" maxlength="1000" placeholder="Type your question" aria-label="Your question" style="width:100%;padding:10px;border:1px solid #C9D3E0;border-radius:10px;font:inherit"></textarea><button class="btn" type="submit" style="align-self:flex-start">Send</button></form>';
    } else if (state.tab === "deadlines") {
      body = "<h2>Deadlines</h2><p class=\"faint\">I text you 30, 7 and 1 day before each one.</p>" +
        (pend.length || open.length ? '<div class="list">' + pend.concat(open).map(dlRow).join("") + "</div>" : '<div class="empty">No deadlines yet. Add one below, or text me a photo of a bill.</div>') +
        '<form class="add" id="add"><input name="title" placeholder="e.g. Pay credit card" maxlength="120" aria-label="Title"/><input name="due_date" type="date" aria-label="Due date"/><input name="amount_dollars" placeholder="$ amount" inputmode="decimal" aria-label="Amount"/><button class="btn" type="submit">Add</button></form>' +
        (done.length ? '<div class="section"><h2>Done</h2><div class="list">' + done.map(dlRow).join("") + "</div></div>" : "");
    } else if (state.tab === "records") {
      var docsF = d.documents.filter(function (x) { return (state.fy === "all" || String(x.tax_year || "none") === state.fy) && (state.ff === "all" || (x.folder || "other") === state.ff); });
      var years = {}; d.documents.forEach(function (x) { years[x.tax_year || "none"] = 1; });
      var yk = Object.keys(years).sort(function (p, q) { return p === "none" ? 1 : q === "none" ? -1 : q - p; });
      var groups = {}; docsF.forEach(function (x) { (groups[x.tax_year || "none"] = groups[x.tax_year || "none"] || []).push(x); });
      body = "<h2>Records</h2><p class=\"faint\">Keep receipts, tax papers and anything else you need to hold on to. Many people keep tax records for at least three years; ask your tax professional how long to keep yours.</p>" +
        (!paid(d) ? '<div class="empty">Uploading records is part of FileFirm ($29/month). <button class="link" data-act="subscribe" type="button">Subscribe to unlock it</button>. You can still see everything you have, and your deadlines stay free.</div>' : '<form class="upload" id="up"><div><label class="f">Choose files<input name="files" type="file" multiple accept="image/*,application/pdf" aria-label="Files to add"/></label><span class="faint">Photos or PDFs, up to 10 MB each.</span></div>' +
        '<label class="f">Tax year<select name="tax_year">' + yearOpts("", "No year") + '</select></label><label class="f">Folder<select name="folder">' + folderOpts("tax") + '</select></label><button class="btn" type="submit">Add to my records</button></form>') +
         (d.documents.length ? saveCard() : "") + '<div class="filters"><label class="f">Year<select data-act="fy" aria-label="Filter by year"><option value="all">All years</option>' + yk.map(function (k) { return '<option value="' + k + '"' + (state.fy === k ? " selected" : "") + ">" + (k === "none" ? "No year" : k) + "</option>"; }).join("") + '</select></label>' +
        '<label class="f">Folder<select data-act="ff" aria-label="Filter by folder"><option value="all">All folders</option>' + FOLDERS.map(function (f) { return '<option value="' + f[0] + '"' + (state.ff === f[0] ? " selected" : "") + ">" + f[1] + "</option>"; }).join("") + "</select></label></div>" +
        (docsF.length ? Object.keys(groups).sort(function (p, q) { return p === "none" ? 1 : q === "none" ? -1 : q - p; }).map(function (k) {
          return '<div class="section"><h2>' + (k === "none" ? "No year" : k) + '</h2><div class="docs">' + groups[k].map(function (x) {
            var name = x.title || x.vendor || KIND[x.doc_type || x.category] || "Document";
            return '<div class="doc"><strong class="wrap">' + esc(name) + (x.needs_review ? ' <span class="pill warn">Review</span>' : "") + '</strong><span class="faint">' + esc(folderName(x.folder)) + (x.vendor && x.vendor !== name ? " · " + esc(x.vendor) : "") + " · " + fdate(x.doc_date || x.created_at) + (x.amount_cents != null ? " · " + usd(x.amount_cents) : "") + "</span>" +
              (x.summary ? '<span class="faint wrap">' + esc(x.summary) + "</span>" : "") + (x.due_date ? '<span class="faint">Due ' + fdate(x.due_date) + "</span>" : "") +
              '<div class="mini"><select data-act="dyear" data-id="' + x.id + '" aria-label="Tax year of ' + esc(name) + '">' + yearOpts(x.tax_year, "No year") + '</select><select data-act="dfolder" data-id="' + x.id + '" aria-label="Folder of ' + esc(name) + '">' + folderOpts(x.folder || "other") + "</select></div><div>" +
              (x.link ? '<a href="' + esc(x.link) + '" target="_blank" rel="noopener noreferrer">Open link</a>' : '<a href="/app/api/documents/' + x.id + '/file" target="_blank" rel="noopener">View</a>') + ' · <button class="link" data-act="ddel" data-id="' + x.id + '">Delete</button></div></div>';
          }).join("") + "</div></div>";
        }).join("") : '<div class="empty">' + (d.documents.length ? "Nothing matches those filters." : "Nothing here yet. Add old receipts and tax papers above, or text a photo or link to Cadence.") + "</div>");
    } else {
      var tp = d.tax_payments, proofDocs = d.documents.filter(function (x) { return !x.link; });
      var where = { federal: 'Check your <a href="https://www.irs.gov/payments/view-your-tax-account" target="_blank" rel="noopener noreferrer">IRS Online Account</a> (about two business days after paying) or your bank statement.', state: "Check your state revenue department's website or your bank statement.", local: "Check with your city or county tax office or your bank statement.", other: "Check your bank statement or the agency you paid." };
      body = "<h2>Tax payments</h2><p class=\"faint\">FileFirm keeps your proof in one place. Only you can confirm a payment with the IRS or your state, so the last step is yours.</p>" +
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
    root.innerHTML = '<div class="top"><div class="brand">File<span>Firm</span></div><div class="who"><span>' + esc(m.first_name || m.phone) + '</span><button class="link" data-act="logout">Log out</button></div></div><div class="wrapper"><div class="tabs" role="tablist">' +
      tabs.map(function (t) { return '<button class="tab" role="tab" data-act="tab" data-tab="' + t[0] + '" aria-selected="' + (state.tab === t[0]) + '">' + t[1] + (t[2] ? '<span class="n">' + t[2] + "</span>" : "") + "</button>"; }).join("") + '</div><div class="sheet">' + body + "</div></div>";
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
