(function () {
  "use strict";
  var root = document.getElementById("root"), toastEl = document.getElementById("toast"), state = { tab: "home", data: null };
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function toast(t, bad) { toastEl.textContent = t; toastEl.className = "toast" + (bad ? " bad" : ""); toastEl.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(function () { toastEl.hidden = true; }, 3200); }
  function api(method, path, body) {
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
  var PLAN = { free: "Free", filefirm: "FileFirm", pro: "FileFirm Pro" };

  /* ───── login ───── */
  function renderLogin(step, phone, note) {
    root.innerHTML = '<div class="login"><div class="box"><div class="brand">File<span>Firm</span></div>' +
      (step === "code"
        ? '<h1>Enter your code</h1><p class="faint">We texted a 6-digit code to ' + esc(phone) + '.</p><form id="f2" style="display:grid;gap:12px"><input class="code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" aria-label="6-digit code" autofocus/><button class="btn" type="submit">Log in</button></form><button class="link" id="back" type="button">Use a different number or send a new code</button>'
        : '<h1>Log in to your dashboard</h1><p class="faint">Enter the mobile number you use with FileFirm. We will text you a one-time code.</p><form id="f1" style="display:grid;gap:12px"><input name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="(770) 555-0123" aria-label="Mobile number" autofocus/><button class="btn" type="submit">Text me a code</button></form>') +
      '<div id="m">' + (note ? '<div class="msg ok">' + esc(note) + "</div>" : "") + "</div></div></div>";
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
  function view() {
    var d = state.data, m = d.member, dls = d.deadlines, open = dls.filter(function (x) { return x.status === "open"; }), pend = dls.filter(function (x) { return x.status === "pending"; }), done = dls.filter(function (x) { return x.status === "done"; });
    var next = open[0], name = m.first_name || "there";
    var tabs = [["home", "Home"], ["deadlines", "Deadlines", open.length + pend.length], ["documents", "Documents", d.documents.length]];
    var body = "";
    if (state.tab === "home") {
      body = "<h1>Hi, " + esc(name) + "</h1><p class=\"faint\">" + esc(m.business_name || "Your business") + (m.state ? " · " + esc(m.state) : "") + " · " + esc(PLAN[m.plan] || "Free") + " plan</p>" +
        '<div class="tiles"><div class="tile"><b>' + open.length + "</b><span>Open deadlines</span></div><div class=\"tile\"><b>" + (next ? when(next.due_date) : "–") + "</b><span>" + (next ? "Next: " + esc(next.title) : "Nothing coming up") + '</span></div><div class="tile"><b>' + d.documents.length + "</b><span>Documents filed</span></div></div>" +
        (pend.length ? '<h2>Waiting on you</h2><div class="list">' + pend.map(dlRow).join("") + "</div>" : "") +
        '<div class="section"><h2>File something</h2><p class="faint">Text a photo of a receipt, bill or piece of mail to Cadence and it is filed here automatically.</p></div>';
    } else if (state.tab === "deadlines") {
      body = "<h2>Deadlines</h2><p class=\"faint\">I text you 30, 7 and 1 day before each one.</p>" +
        (pend.length || open.length ? '<div class="list">' + pend.concat(open).map(dlRow).join("") + "</div>" : '<div class="empty">No deadlines yet. Add one below, or text me a photo of a bill.</div>') +
        '<form class="add" id="add"><input name="title" placeholder="e.g. Pay credit card" maxlength="120" aria-label="Title"/><input name="due_date" type="date" aria-label="Due date"/><input name="amount_dollars" placeholder="$ amount" inputmode="decimal" aria-label="Amount"/><button class="btn" type="submit">Add</button></form>' +
        (done.length ? '<div class="section"><h2>Done</h2><div class="list">' + done.map(dlRow).join("") + "</div></div>" : "");
    } else {
      body = "<h2>Documents</h2>" + (d.documents.length ? '<div class="docs">' + d.documents.map(function (x) {
        return '<div class="doc"><strong>' + esc(KIND[x.doc_type || x.category] || "Document") + (x.needs_review ? ' <span class="pill warn">Review</span>' : "") + "</strong>" + (x.vendor ? "<span class=\"wrap\">" + esc(x.vendor) + "</span>" : "") +
          '<span class="faint">' + fdate(x.doc_date || x.created_at) + (x.amount_cents != null ? " · " + usd(x.amount_cents) : "") + "</span>" + (x.summary ? '<span class="faint wrap">' + esc(x.summary) + "</span>" : "") +
          (x.due_date ? '<span class="faint">Due ' + fdate(x.due_date) + "</span>" : "") + (x.link ? '<a href="' + esc(x.link) + '" target="_blank" rel="noopener noreferrer">Open link</a>' : '<a href="/app/api/documents/' + x.id + '/file" target="_blank" rel="noopener">View photo</a>') + '</div>';
      }).join("") + "</div>" : '<div class="empty">Nothing filed yet. Text a photo or a link to Cadence and it shows up here.</div>');
    }
    root.innerHTML = '<div class="top"><div class="brand">File<span>Firm</span></div><div class="who"><span>' + esc(m.first_name || m.phone) + '</span><button class="link" data-act="logout">Log out</button></div></div><div class="wrapper"><div class="tabs" role="tablist">' +
      tabs.map(function (t) { return '<button class="tab" role="tab" data-act="tab" data-tab="' + t[0] + '" aria-selected="' + (state.tab === t[0]) + '">' + t[1] + (t[2] ? '<span class="n">' + t[2] + "</span>" : "") + "</button>"; }).join("") + '</div><div class="sheet">' + body + "</div></div>";
    var add = document.getElementById("add");
    if (add) add.onsubmit = function (ev) { ev.preventDefault(); var f = ev.target;
      api("POST", "/deadlines", { title: f.title.value, due_date: f.due_date.value, amount_dollars: f.amount_dollars.value }).then(function () { toast("Added."); return load(); }).catch(function (e) { toast(e.message, true); }); };
  }
  document.addEventListener("click", function (ev) {
    var el = ev.target.closest("[data-act]"); if (!el) return; var a = el.dataset.act;
    if (a === "tab") { state.tab = el.dataset.tab; view(); }
    else if (a === "logout") { api("POST", "/logout", {}).then(function () { state.data = null; renderLogin(); }); }
    else if (a === "dl") { api("PATCH", "/deadlines/" + el.dataset.id, { status: el.dataset.st }).then(function () { return load(); }).catch(function (e) { toast(e.message, true); }); }
  });
  function load() {
    return api("GET", "/me").then(function (d) { state.data = d; view(); }).catch(function (e) { if (e.status === 401) renderLogin(); else root.innerHTML = '<p class="loading">' + esc(e.message) + "</p>"; });
  }
  load();
})();
