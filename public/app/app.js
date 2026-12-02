/* FileFirm customer dashboard.
   Static, no build step. Reads plans/limits from config.js.
   Data comes from an adapter: "demo" (invented, labelled) or "empty" (new member).
   A "live" adapter is NOT built yet — see README.md for the wiring points. */
(function () {
  "use strict";

  var CFG = window.FF_CONFIG;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  /* ───────── preview state (plan + data mode) ───────── */
  var params = new URLSearchParams(location.search);
  function store(k, v) { try { if (v === undefined) return localStorage.getItem("ff_" + k); localStorage.setItem("ff_" + k, v); } catch (e) {} return null; }
  var state = {
    plan: params.get("plan") || store("plan") || "free",
    mode: params.get("data") || store("mode") || "demo",
  };
  if (!CFG.PLANS[state.plan]) state.plan = "free";
  if (state.mode !== "demo" && state.mode !== "empty") state.mode = "demo";

  function data() {
    return state.mode === "demo" ? window.FF_DEMO.build(new Date(), state.plan) : window.FF_EMPTY;
  }
  var isDemo = function () { return state.mode === "demo"; };

  /* ───────── entitlements ───────── */
  function can(feature) {
    if (CFG.ALWAYS_AVAILABLE.indexOf(feature) !== -1) return true;
    return !!CFG.PLANS[state.plan].features[feature];
  }
  function minPlanFor(feature) {
    for (var i = 0; i < CFG.PLAN_ORDER.length; i++) {
      if (CFG.PLANS[CFG.PLAN_ORDER[i]].features[feature]) return CFG.PLANS[CFG.PLAN_ORDER[i]].name;
    }
    return null;
  }
  function limitText(v) {
    if (v === "expanded") return "Expanded";
    if (v === "multiple") return "Multiple";
    return String(v);
  }

  /* ───────── formatting ───────── */
  var money = function (n, cents) {
    var abs = Math.abs(n);
    var s = abs.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 });
    return n < 0 ? "−" + s : s;
  };
  var fdate = function (d) { return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }); };
  var fshort = function (d) { return d.toLocaleDateString("en-US", { month: "short", day: "numeric" }); };
  var ftime = function (d) {
    var today = new Date(); var y = new Date(); y.setDate(today.getDate() - 1);
    var t = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    if (d.toDateString() === today.toDateString()) return "Today, " + t;
    if (d.toDateString() === y.toDateString()) return "Yesterday, " + t;
    return fshort(d) + ", " + t;
  };
  var daysUntil = function (d) { return Math.ceil((d.getTime() - Date.now()) / 86400000); };

  /* ───────── shared bits ───────── */
  // The approved circular Cadence contact icon, unaltered; the badge only crops its navy corners.
  var cadenceIcon = function () { return '<span class="cadence-badge"><img src="../cadence-contact.jpg" alt="Cadence" width="112" height="112"/></span>'; };
  var demoBadge = '<span class="badge demo">Demo data</span>';
  var needsBadge = function (t) { return '<span class="badge needs">' + esc(t) + "</span>"; };
  var demoRibbon = function () {
    return isDemo()
      ? '<p class="demo-ribbon" role="note"><strong>Demonstration data.</strong> Every name, amount and document on this page is invented to show the design. Nothing here comes from a real member, bank or Stripe.</p>'
      : "";
  };

  function lockedBlock(title, featureKeys) {
    var names = featureKeys.map(function (k) { return CFG.FEATURE_LABELS[k] || k; });
    var plan = minPlanFor(featureKeys[0]) || "a paid plan";
    return '<div class="locked" role="note">' +
      '<div class="ledger" aria-hidden="true"><i></i><i></i><i></i></div>' +
      '<div class="msg"><strong>' + esc(title) + "</strong> is part of the " + esc(plan) + " membership" +
      (names.length > 1 ? ": " + esc(names.join(", ").toLowerCase()) + "." : ".") +
      ' <a class="text-link" href="#/plans">See membership options</a></div></div>';
  }
  function emptyBlock(title, text) {
    return '<div class="empty"><b>' + esc(title) + "</b><span>" + esc(text) + "</span></div>";
  }
  function waitingBlock(title, text, badge) {
    return '<div class="empty"><b>' + esc(title) + "</b><span>" + esc(text) + "</span><span>" + needsBadge(badge) + "</span></div>";
  }

  /* ───────── folder tabs ───────── */
  var CAP_L = '<svg class="cap" viewBox="0 0 28 44" preserveAspectRatio="none" aria-hidden="true" focusable="false"><path d="M0 44C6 44 8 42 9 36L15 8C16.5 2 20 0 26 0L28 0L28 44Z"/></svg>';
  var CAP_R = '<svg class="cap" viewBox="0 0 28 44" preserveAspectRatio="none" aria-hidden="true" focusable="false"><path d="M28 44C22 44 20 42 19 36L13 8C11.5 2 8 0 2 0L0 0L0 44Z"/></svg>';

  function renderTabs(active) {
    $("#folders").innerHTML = CFG.FOLDERS.map(function (f, i) {
      return '<a class="folder-tab" style="--i:' + i + '" href="#/' + f.key + '"' +
        (f.key === active ? ' aria-current="page"' : "") + ">" + CAP_L +
        '<span class="label">' + esc(f.label) + "</span>" + CAP_R + "</a>";
    }).join("");
    // Centre the open folder in the (scrollbar-less) tab row on small screens.
    // Horizontal only: scrollIntoView can nudge the row vertically and open a gap under the tabs.
    var row = $("#folders"), cur = $('.folder-tab[aria-current="page"]');
    if (row && cur) row.scrollLeft = Math.max(0, cur.offsetLeft - (row.clientWidth - cur.offsetWidth) / 2);
  }

  function renderChrome() {
    var d = data();
    $("#brandMark").innerHTML = (window.FF && window.FF.iconSVG) || "";
    $("#whoBusiness").textContent = d.business ? d.business.name : "Your business";
    $("#planLink").textContent = "Membership: " + CFG.PLANS[state.plan].name;
    $$(".preview-bar button").forEach(function (b) {
      b.setAttribute("aria-pressed", String(state[b.dataset.set] === b.dataset.value));
    });
  }

  /* ───────── HOME ───────── */
  function viewHome() {
    var d = data();
    var h = new Date().getHours();
    var greet = h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
    var dateStr = new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });

    var overview;
    if (d.business) {
      overview = "Here is where <strong>" + esc(d.business.name) + "</strong> stands: " + d.docs.length + " documents filed and " +
        d.deadlines.length + " deadline" + (d.deadlines.length === 1 ? "" : "s") + " ahead.";
    } else {
      overview = "Your filing cabinet is set up and empty. Once documents and business details are on file, an overview of your business will appear here.";
    }

    var memo;
    if (d.attention.length) {
      memo = "<ol>" + d.attention.map(function (a, i) {
        var needs = a.level === "Needs you";
        return '<li><span class="n" aria-hidden="true">' + (i + 1) + "</span><div>" +
          '<span class="tag ' + (needs ? "needs" : "heads") + '">' + esc(a.level) + "</span>" + esc(a.text) +
          (a.due ? '<span class="due">Due ' + esc(fdate(a.due)) + " · " + daysUntil(a.due) + " days</span>" : "") +
          "</div></li>";
      }).join("") + "</ol>";
    } else {
      memo = '<div class="memo-clear"><span class="check" aria-hidden="true">✓</span><div><strong>Nothing needs your attention right now.</strong><br/><span class="faint">Cadence will put something here only when it needs you.</span></div></div>';
    }

    var counts = {};
    d.docs.forEach(function (x) { counts[x.cat] = (counts[x.cat] || 0) + 1; });
    var cabinet = CFG.CABINET.map(function (c) {
      var n = counts[c.key] || 0;
      return '<a class="folder-card" href="#/files?cat=' + c.key + '" aria-label="' + esc(c.label) + ", " + n + " document" + (n === 1 ? "" : "s") + '">' +
        '<span class="f-back"><span class="f-tab"></span></span>' +
        '<span class="f-papers" aria-hidden="true"><i></i><i></i></span>' +
        '<span class="f-front"><span class="f-label">' + esc(c.label) + "</span>" +
        '<span class="f-count">' + (n === 0 ? "Empty" : n + " document" + (n === 1 ? "" : "s")) + "</span></span></a>";
    }).join("");

    var feed = d.feed.length
      ? '<ul class="feed">' + d.feed.map(function (f) {
          return "<li><div>" + esc(f.text) + '<span class="when">' + esc(ftime(f.when)) + '</span></div><span class="stamp">' + esc(f.stamp) + "</span></li>";
        }).join("") + "</ul>"
      : emptyBlock("Nothing handled yet", "When Cadence files a document, processes a receipt or spots a deadline, it will be listed here.");

    return demoRibbon() +
      '<section class="welcome"><p class="eyebrow date">' + esc(dateStr) + "</p>" +
      "<h1>" + greet + ", " + esc(d.user.firstName) + ".</h1>" +
      '<p class="lede">' + overview + "</p></section>" +

      '<section class="section" aria-labelledby="h-desk"><div class="memo">' +
      '<div class="memo-head">' + cadenceIcon() + '<div><div class="memo-title" id="h-desk">From the Desk of Cadence</div>' +
      '<div class="memo-sub">What needs you, in order</div></div></div>' + memo + "</div></section>" +

      '<section class="section" aria-labelledby="h-cab"><div class="section-head"><h2 id="h-cab">Your Filing Cabinet</h2>' +
      (isDemo() ? demoBadge : "") + "</div>" +
      '<div class="cabinet-grid">' + cabinet + "</div></section>" +

      '<section class="section" aria-labelledby="h-over"><div class="section-head"><h2 id="h-over">Business Overview</h2>' +
      (isDemo() && can("transactions") ? demoBadge : "") + "</div>" + overviewHtml(d) + "</section>" +

      '<section class="section" aria-labelledby="h-feed"><div class="section-head"><h2 id="h-feed">Recently Handled by Cadence</h2>' +
      (isDemo() ? demoBadge : "") + "</div>" + feed + "</section>";
  }

  function overviewHtml(d) {
    function stat(label, feature, valueFn, subFn) {
      if (!can(feature)) return '<div class="stat is-off"><span class="k">' + esc(label) + '</span><span class="v">—</span><span class="s">Available with FileFirm</span></div>';
      if (!d.overview) return '<div class="stat is-off"><span class="k">' + esc(label) + '</span><span class="v">—</span><span class="s">Waiting for a connected account</span></div>';
      return '<div class="stat"><span class="k">' + esc(label) + '</span><span class="v">' + valueFn(d.overview) + '</span><span class="s">' + esc(subFn ? subFn(d.overview) : "") + "</span></div>";
    }
    var next = d.deadlines[0];
    var cards =
      stat("Monthly income", "transactions", function (o) { return money(o.income); }, function () { return "This month so far"; }) +
      stat("Monthly expenses", "transactions", function (o) { return money(o.expenses); }, function () { return "This month so far"; }) +
      stat("Estimated profit", "transactions", function (o) { return money(o.profit); }, function () { return "Income minus expenses"; }) +
      stat("Receipt coverage", "receiptMatching", function (o) { return Math.round(o.receiptsMatched / o.receiptsTotal * 100) + "%"; },
        function (o) { return o.receiptsMatched + " of " + o.receiptsTotal + " transactions have a receipt"; }) +
      stat("Estimated tax reserve", "taxReserve", function (o) { return money(o.reserveSaved); },
        function (o) { return "of about " + money(o.reserveTarget) + " · an estimate, not tax advice"; }) +
      '<div class="stat"><span class="k">Upcoming deadlines</span><span class="v">' + d.deadlines.length + '</span><span class="s">' +
      (next ? "Next: " + esc(next.title) + ", " + esc(fshort(next.due)) : "None on file yet") + "</span></div>";

    var note = "";
    if (!can("transactions")) {
      note = '<p class="faint" style="margin-top:14px">Money figures appear with a FileFirm membership and a connected account. <a class="text-link" href="#/plans">See membership options</a></p>';
    } else if (!d.overview) {
      note = '<p class="faint" style="margin-top:14px">' + needsBadge("Needs backend") + " Connecting a financial account is not available yet, so no money figures are shown rather than invented ones.</p>";
    }
    return '<div class="stat-grid">' + cards + "</div>" + note;
  }

  /* ───────── MY FIRM ───────── */
  function viewFirm() {
    var d = data(), b = d.business;
    var head = '<div class="page-head"><p class="eyebrow">The permanent record</p><h1>My Firm</h1>' +
      '<p class="lede">The legal facts about your business, kept in one place so no one has to ask you for them twice.</p></div>';
    if (!b) {
      return head + emptyBlock("Nothing on file yet", "Legal name, formation date, registered agent and addresses will be kept here once they are on your record.") +
        '<p class="faint" style="margin-top:14px">' + needsBadge("Needs backend") + " Loading your saved business details into this page is not wired up yet.</p>";
    }
    var none = '<span class="none">Not on file</span>';
    var row = function (k, v) { return '<div class="row"><dt>' + esc(k) + "</dt><dd>" + (v || none) + "</dd></div>"; };
    return demoRibbon() + head +
      '<section class="section" style="margin-top:28px"><h2 style="margin-bottom:14px">Legal information</h2><dl class="record">' +
      row("Legal name", esc(b.name)) + row("Entity type", esc(b.entity)) + row("Registration state", esc(b.state)) +
      row("Formation date", esc(fdate(b.formed))) + row("EIN", esc(b.ein)) + row("Registered agent", esc(b.agent)) +
      "</dl></section>" +
      '<div class="two-col section"><div><h2 style="margin-bottom:14px">Addresses</h2><dl class="record">' +
      b.addresses.map(function (a) { return row(a.kind, esc(a.text)); }).join("") + "</dl></div>" +
      '<div><h2 style="margin-bottom:14px">Important contacts</h2><dl class="record">' +
      b.contacts.map(function (c) { return row(c.role, esc(c.name) + '<br/><span class="faint">' + esc(c.detail) + "</span>"); }).join("") +
      "</dl></div></div>" +
      '<section class="section"><h2 style="margin-bottom:14px">Business history</h2><ul class="timeline">' +
      b.history.map(function (h) { return "<li><strong>" + esc(h.text) + '</strong><br/><span class="faint">' + esc(fdate(h.date)) + "</span></li>"; }).join("") +
      "</ul></section>";
  }

  /* ───────── MONEY ───────── */
  function viewMoney() {
    var d = data();
    var head = '<div class="page-head"><p class="eyebrow">Income, expenses &amp; reserves</p><h1>Money</h1>' +
      '<p class="lede">Where your money came from, where it went, and which receipts go with it.</p></div>';

    var receipts = d.docs.filter(function (x) { return x.cat === "receipts"; });
    var receiptsHtml = receipts.length
      ? '<div class="list">' + receipts.map(function (r) {
          return '<div class="item"><div>' + esc(r.title) + '<div class="sub">' + esc(fdate(r.date)) + " · " + esc(r.source) + '</div></div><span class="chip">Filed</span></div>';
        }).join("") + "</div>"
      : emptyBlock("No receipts filed yet", "Receipts you send to Cadence are filed under Receipts.");

    var body = '<section class="section"><div class="section-head"><h2>Receipts filed</h2>' + (isDemo() ? demoBadge : "") + "</div>" + receiptsHtml + "</section>";

    if (!can("transactions")) {
      body += '<section class="section"><h2 style="margin-bottom:14px">Accounts, transactions &amp; tax reserve</h2>' +
        lockedBlock("Connecting an account", ["connectedAccount", "transactionCategorization", "receiptMatching", "missingReceiptDetection", "taxReserve", "financialReports", "accountantPackage"]) + "</section>";
      return demoRibbon() + head + body;
    }

    if (!d.accounts.length) {
      body += '<section class="section"><h2 style="margin-bottom:14px">Connected accounts</h2>' +
        waitingBlock("No account connected", "Once a financial account is connected, income, expenses, receipt matching and your tax reserve show up here.", "Needs backend: bank connection not built yet") +
        '<div class="btn-row" style="margin-top:14px"><button class="btn" disabled>Connect an account</button></div></section>';
      return head + body;
    }

    var o = d.overview;
    body += '<section class="section"><div class="section-head"><h2>Income &amp; expenses</h2>' + demoBadge + '</div><div class="stat-grid">' +
      '<div class="stat"><span class="k">Income</span><span class="v">' + money(o.income) + '</span><span class="s">This month so far</span></div>' +
      '<div class="stat"><span class="k">Expenses</span><span class="v">' + money(o.expenses) + '</span><span class="s">This month so far</span></div>' +
      '<div class="stat"><span class="k">Estimated profit</span><span class="v">' + money(o.profit) + '</span><span class="s">Income minus expenses</span></div>' +
      '<div class="stat"><span class="k">Estimated tax reserve</span><span class="v">' + money(o.reserveSaved) + '</span><span class="s">of about ' + money(o.reserveTarget) + " · an estimate, not tax advice</span></div></div></section>" +

      '<section class="section"><div class="section-head"><h2>Connected accounts</h2>' + demoBadge + '</div><div class="list">' +
      d.accounts.map(function (a) { return '<div class="item"><div>' + esc(a.name) + " ••••" + esc(a.mask) + '<div class="sub">' + esc(a.note) + '</div></div><span class="chip ok">Connected</span></div>'; }).join("") + "</div>" +
      (state.plan === "filefirm" ? '<p class="faint" style="margin-top:10px">Your plan includes one connected account.</p>' : "") + "</section>" +

      '<section class="section"><div class="section-head"><h2>Transactions &amp; receipt matching</h2>' + demoBadge + '</div><div class="list">' +
      d.transactions.map(function (t) {
        var chip = t.receipt === null ? "" : t.receipt ? '<span class="chip ok">Receipt matched</span>' : '<span class="chip warn">Receipt missing</span>';
        return '<div class="item"><div>' + esc(t.name) + '<div class="sub">' + esc(fshort(t.date)) + " · " + esc(t.category) + '</div></div><div style="display:flex;gap:10px;align-items:center">' + chip +
          '<span class="amt ' + (t.amount < 0 ? "neg" : "pos") + '">' + money(t.amount, true) + "</span></div></div>";
      }).join("") + "</div></section>" +

      '<section class="section"><div class="section-head"><h2>Recurring expenses</h2>' + demoBadge + '</div><div class="list">' +
      d.recurring.map(function (r) { return '<div class="item"><div>' + esc(r.name) + '<div class="sub">' + esc(r.every) + '</div></div><span class="amt">' + money(r.amount) + "</span></div>"; }).join("") + "</div></section>" +

      '<section class="section"><div class="section-head"><h2>Reports</h2>' + demoBadge + '</div><div class="list">' +
      d.reports.concat(can("accountantPackage") ? ["Accountant-ready records package"] : []).concat(can("advancedReporting") ? ["Advanced reporting"] : [])
        .map(function (r) { return '<div class="item"><div>' + esc(r) + '</div><button class="btn secondary" disabled>Preview only</button></div>'; }).join("") + "</div></section>";

    return demoRibbon() + head + body;
  }

  /* ───────── FILES ───────── */
  var filesView = { cat: "all", q: "", sel: null };

  function viewFiles(query) {
    filesView.cat = (query && query.get("cat")) || "all";
    filesView.sel = null;
    var d = data();
    var pills = [{ key: "all", label: "All" }].concat(CFG.CABINET).map(function (c) {
      return '<button type="button" class="pill" data-cat="' + c.key + '" aria-pressed="' + (filesView.cat === c.key) + '">' + esc(c.label) + "</button>";
    }).join("");
    return demoRibbon() +
      '<div class="page-head"><p class="eyebrow">The complete cabinet</p><h1>Files</h1>' +
      '<p class="lede">Cadence sorts what you send into the right folder. Search, filter, or open anything.</p></div>' +
      '<div class="toolbar" style="margin-top:22px"><label class="sr-only" for="q">Search files</label>' +
      '<input id="q" class="search" type="search" placeholder="Search your files" autocomplete="off"/></div>' +
      '<div class="pills" role="group" aria-label="Filter by folder" style="margin-bottom:18px">' + pills + "</div>" +
      '<div id="filesBody"></div>' +
      '<p class="faint" style="margin-top:22px">Your original documents stay available to you on every plan, including after a downgrade.</p>';
  }

  function renderFilesBody() {
    var d = data();
    var q = filesView.q.trim().toLowerCase();
    var rows = d.docs.filter(function (x) {
      return (filesView.cat === "all" || x.cat === filesView.cat) && (!q || x.title.toLowerCase().indexOf(q) !== -1);
    }).sort(function (a, b) { return b.date - a.date; });
    var catLabel = function (k) { var c = CFG.CABINET.filter(function (x) { return x.key === k; })[0]; return c ? c.label : k; };
    var sel = rows.filter(function (r) { return r.id === filesView.sel; })[0];

    var list;
    if (!d.docs.length) {
      list = emptyBlock("Your cabinet is empty", "Documents and receipts Cadence files for you will appear here, sorted into folders.") +
        '<p class="faint" style="margin-top:12px">' + needsBadge("Needs backend") + " Showing your stored documents here is not wired up yet.</p>";
    } else if (!rows.length) {
      list = emptyBlock("No matches", "Try a different search or folder.");
    } else {
      list = '<div class="files-layout"><div class="list">' + rows.map(function (r) {
        return '<button type="button" class="doc-row" data-id="' + r.id + '" aria-pressed="' + (r.id === filesView.sel) + '"><div>' + esc(r.title) +
          '<div class="sub">' + esc(catLabel(r.cat)) + " · " + esc(fdate(r.date)) + '</div></div><span class="chip">' + esc(r.source) + "</span></button>";
      }).join("") + "</div>" +
      '<aside class="preview" aria-live="polite">' + (sel
        ? '<h3>' + esc(sel.title) + '</h3><p class="faint">' + esc(catLabel(sel.cat)) + " · " + esc(fdate(sel.date)) + " · " + esc(sel.source) +
          '</p><div class="page" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>' +
          '<div class="btn-row"><button class="btn" disabled>Open</button><button class="btn secondary" disabled>Download original</button></div>' +
          '<p class="faint" style="margin-top:10px">' + (isDemo() ? "Demo item — there is no real file behind it. " : "") + "Opening and downloading originals works once file storage is connected.</p>"
        : '<p class="faint">Select a document to see details here.</p>') + "</aside></div>";
    }
    $("#filesBody").innerHTML = list;
  }

  /* ───────── DEADLINES ───────── */
  function viewDeadlines() {
    var d = data();
    var head = '<div class="page-head"><p class="eyebrow">Obligations &amp; reminders</p><h1>Deadlines</h1>' +
      '<p class="lede">What is coming up, how to take care of it, and what is already done.</p></div>';

    var upcoming = d.deadlines.length
      ? d.deadlines.map(function (x) {
          var n = daysUntil(x.due);
          return '<details class="dl"><summary><div class="when-box"><b>' + x.due.getDate() + "</b><span>" + x.due.toLocaleDateString("en-US", { month: "short" }) + "</span></div>" +
            "<div><strong>" + esc(x.title) + '</strong><div class="faint">' + esc(x.kind) + '</div></div><span class="chip ' + (n <= 21 ? "warn" : "") + '">' + n + " days</span></summary>" +
            '<div class="body"><strong style="color:var(--navy)">How to handle it.</strong> ' + esc(x.how) + "</div></details>";
        }).join("")
      : emptyBlock("No deadlines on file yet", "Annual reports, estimated tax payments and renewals will be listed here once Cadence knows your business details.") +
        '<p class="faint" style="margin-top:12px">' + needsBadge("Needs backend") + " Deadline reminders by text are still being built.</p>";

    var reminders = can("advancedReminders")
      ? '<p class="faint" style="margin-top:6px">Your plan includes advanced compliance reminders.</p>'
      : '<p class="faint" style="margin-top:6px">Basic deadline tracking is included. Advanced compliance reminders come with FileFirm. <a class="text-link" href="#/plans">See membership options</a></p>';

    var done = d.completed.length
      ? '<div class="list">' + d.completed.map(function (c) { return '<div class="item"><div>' + esc(c.title) + '<div class="sub">Completed ' + esc(fdate(c.done)) + '</div></div><span class="chip ok">Done</span></div>'; }).join("") + "</div>"
      : emptyBlock("Nothing completed yet", "Finished filings and payments are kept here as your history.");

    return demoRibbon() + head +
      '<section class="section" style="margin-top:28px"><div class="section-head"><h2>Coming up</h2>' + (isDemo() ? demoBadge : "") + "</div>" + upcoming + reminders + "</section>" +
      '<section class="section"><div class="section-head"><h2>Completion history</h2>' + (isDemo() ? demoBadge : "") + "</div>" + done + "</section>";
  }

  /* ───────── CADENCE ───────── */
  function viewCadence() {
    var d = data(), P = CFG.PLANS[state.plan], L = P.limits;
    function meter(label, used, cap) {
      var numeric = typeof cap === "number";
      var pct = numeric && used != null ? Math.min(100, Math.round(used / cap * 100)) : 0;
      return '<div class="meter"><div class="row"><span>' + esc(label) + "</span><span>" +
        (used != null && numeric ? used + " of " + cap : limitText(cap)) + (used == null || !numeric ? " per month" : " this month") + "</span></div>" +
        (used != null && numeric ? '<div class="bar" role="img" aria-label="' + pct + ' percent used"><b style="width:' + pct + '%"></b></div>' : "") + "</div>";
    }
    var u = d.usage;
    var thread = d.thread.length
      ? '<div class="thread">' + d.thread.map(function (m) {
          return '<div class="bubble ' + m.from + '">' + esc(m.text) + "<time>" + esc(ftime(m.when)) + "</time></div>";
        }).join("") + "</div>"
      : '<div class="thread"><span class="muted">No conversation yet. Your text thread with Cadence will appear here.</span></div>';

    return demoRibbon() +
      '<div class="cadence-head">' + cadenceIcon() + '<div><p class="eyebrow">Your business assistant</p><h1 style="margin-top:2px">Cadence</h1></div></div>' +
      '<p class="lede">Cadence is an assistant, not a person. It keeps your records in order and tells you when something needs you.</p>' +

      '<div class="two-col section" style="margin-top:28px"><div>' +
      '<div class="section-head"><h2>Conversation</h2>' + (isDemo() ? demoBadge : "") + "</div>" + thread +
      '<div class="composer"><label class="sr-only" for="msg">Message Cadence</label><input id="msg" disabled placeholder="Messaging from this page is not available yet"/><button class="btn" disabled>Send</button></div>' +
      '<p class="faint" style="margin-top:10px">To talk to Cadence today, text <strong>' + esc(CFG.CADENCE_PHONE) + "</strong>.</p></div>" +

      "<div>" +
      '<div class="section-head"><h2>Your plan\'s allowance</h2></div>' +
      meter("Document submissions", u && u.submissions, L.submissions) +
      meter("Ask Cadence questions", u && u.askQuestions, L.askQuestions) +
      meter("Business-mail explanations", u && u.mailExplanations, L.mailExplanations) +
      (isDemo() ? "" : '<p class="faint">Usage will be counted once these features are live.</p>') +
      '<div class="section-head" style="margin-top:26px"><h2>What works today</h2></div>' +
      '<div class="list">' +
      '<div class="item"><div>Text onboarding with Cadence<div class="sub">Name, business, state and entity type</div></div><span class="chip ok">Live</span></div>' +
      '<div class="item"><div>Texting a photo of a receipt or mail<div class="sub">Saved and filed as receipt, mail or other — contents are not read yet</div></div><span class="chip ok">Live</span></div>' +
      '<div class="item"><div>STOP, START, HELP and STATUS by text<div class="sub">Opt out any time, on every plan</div></div><span class="chip ok">Live</span></div>' +
      '<div class="item"><div>Reading documents &amp; sorting automatically</div><span class="chip">In progress</span></div>' +
      '<div class="item"><div>Deadline reminders by text</div><span class="chip">In progress</span></div>' +
      '<div class="item"><div>Answers drawn from your records</div><span class="chip">In progress</span></div>' +
      "</div></div></div>";
  }

  /* ───────── PLANS ───────── */
  function viewPlans() {
    var cards = CFG.PLAN_ORDER.map(function (k) {
      var p = CFG.PLANS[k], cur = k === state.plan;
      var price = p.price.month === 0 ? "$0" : "$" + p.price.month + "<small>/month</small>";
      var year = p.price.year ? '<div class="faint">or $' + p.price.year + " per year</div>" : '<div class="faint">Always free</div>';
      return '<article class="plan' + (cur ? " current" : "") + '"><h3>' + esc(p.name) + (cur ? " " + '<span class="badge needs">Current</span>' : "") + "</h3>" +
        '<div class="price">' + price + "</div>" + year + '<p class="muted">' + esc(p.blurb) + "</p>" +
        "<ul>" + p.highlights.map(function (h) { return "<li>" + esc(h) + "</li>"; }).join("") + "</ul></article>";
    }).join("");
    return '<div class="page-head"><p class="eyebrow">Membership</p><h1>Choose what fits</h1>' +
      '<p class="lede">You can see everything that exists. Nothing here is shown with made-up numbers, and there are no surprise pop-ups.</p></div>' +
      '<div class="plans">' + cards + "</div>" +
      '<p class="faint" style="margin-top:14px">' + needsBadge("Needs backend") + " Changing plans is not wired to Stripe yet. This page shows the proposed levels from the configuration file.</p>" +
      '<div class="always"><strong>Always yours, on every plan</strong><ul>' +
      "<li>Your original documents</li><li>Exporting your data</li><li>Account security</li><li>Deleting your account</li><li>Opting out of texts</li></ul></div>";
  }

  /* ───────── router ───────── */
  var VIEWS = { home: viewHome, firm: viewFirm, money: viewMoney, files: viewFiles, deadlines: viewDeadlines, cadence: viewCadence, plans: viewPlans };
  var firstRender = true;

  function route() {
    var raw = (location.hash || "#/home").replace(/^#\//, "");
    var parts = raw.split("?");
    var key = VIEWS[parts[0]] ? parts[0] : "home";
    var query = new URLSearchParams(parts[1] || "");
    var sheet = $("#sheet");

    renderChrome();
    renderTabs(key === "plans" ? null : key);
    sheet.innerHTML = VIEWS[key](query);
    if (key === "files") { bindFiles(); renderFilesBody(); }

    sheet.classList.remove("is-opening"); void sheet.offsetWidth; sheet.classList.add("is-opening");
    document.title = (key === "home" ? "" : (key === "plans" ? "Membership" : CFG.FOLDERS.filter(function (f) { return f.key === key; })[0].label) + " · ") + "FileFirm";
    if (!firstRender) { sheet.focus({ preventScroll: true }); window.scrollTo(0, 0); }
    firstRender = false;
  }

  function bindFiles() {
    var sheet = $("#sheet");
    $("#q", sheet).addEventListener("input", function (e) { filesView.q = e.target.value; filesView.sel = null; renderFilesBody(); });
    $$(".pill", sheet).forEach(function (p) {
      p.addEventListener("click", function () {
        filesView.cat = p.dataset.cat; filesView.sel = null;
        $$(".pill", sheet).forEach(function (x) { x.setAttribute("aria-pressed", String(x === p)); });
        renderFilesBody();
      });
    });
    $("#filesBody").addEventListener("click", function (e) {
      var row = e.target.closest(".doc-row");
      if (!row) return;
      filesView.sel = row.dataset.id; renderFilesBody();
      var again = $('.doc-row[data-id="' + row.dataset.id + '"]'); if (again) again.focus();
    });
  }

  $$(".preview-bar button").forEach(function (b) {
    b.addEventListener("click", function () { state[b.dataset.set] = b.dataset.value; store(b.dataset.set, b.dataset.value); route(); });
  });
  window.addEventListener("hashchange", route);
  route();
})();
