/* FileFirm Back Office UI. No inline scripts (CSP). All data goes through /api/admin with a bearer token;
   the server and the database both refuse anyone who is not an admin. */
(function () {
  "use strict";
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var esc = function (v) { return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var app = $("#app");

  /* ───────── session ───────── */
  var session = null;
  try { session = JSON.parse(sessionStorage.getItem("ff_bo") || "null"); } catch (e) {}
  function setSession(s) { session = s; try { s ? sessionStorage.setItem("ff_bo", JSON.stringify(s)) : sessionStorage.removeItem("ff_bo"); } catch (e) {} }

  async function raw(method, path, body, token) {
    var r = await fetch("/api/admin" + path, { method: method, headers: Object.assign({ "Content-Type": "application/json" }, token ? { Authorization: "Bearer " + token } : {}), body: body === undefined ? undefined : JSON.stringify(body) });
    var j = null; try { j = await r.json(); } catch (e) {}
    return { ok: r.ok, status: r.status, data: j };
  }
  async function api(method, path, body) {
    if (!session) throw new Error("Sign in required.");
    var r = await raw(method, path, body, session.access_token);
    if (r.status === 401 && session.refresh_token) {                    // one silent refresh, then retry
      var n = await raw("POST", "/refresh", { refresh_token: session.refresh_token });
      if (n.ok) { setSession(n.data); r = await raw(method, path, body, session.access_token); }
    }
    if (r.status === 401 || r.status === 403 && /not a Back Office admin/.test((r.data || {}).error || "")) { setSession(null); renderLogin((r.data || {}).error); throw new Error("signed out"); }
    if (!r.ok) throw new Error((r.data && r.data.error) || "Request failed (" + r.status + ")");
    return r.data;
  }

  /* ───────── formatting ───────── */
  var MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function fdate(v) {
    if (!v) return "—";
    var s = String(v), m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (m && s.length === 10) return MON[+m[2] - 1] + " " + +m[3] + ", " + m[1];
    var d = new Date(s); return isNaN(d) ? "—" : MON[d.getMonth()] + " " + d.getDate() + ", " + d.getFullYear();
  }
  function memberFor(days) {
    if (days == null) return "—"; days = +days;
    if (days < 31) return days + (days === 1 ? " day" : " days");
    var mo = Math.floor(days / 30.44); if (mo < 12) return mo + " mo";
    var y = Math.floor(mo / 12), r = mo % 12; return y + " yr" + (r ? " " + r + " mo" : "");
  }
  var STATUS = { unknown: "Unknown", not_started: "Not started", in_progress: "In progress", registered: "Registered", needs_follow_up: "Needs follow-up" };
  var STATUS_CLS = { registered: "ok", in_progress: "", not_started: "warn", needs_follow_up: "bad", unknown: "" };
  var PLAN = { free: "Free", filefirm: "FileFirm", pro: "FileFirm Pro" };
  var pill = function (t, c) { return '<span class="pill ' + (c || "") + '">' + esc(t) + "</span>"; };
  var dueCls = function (d) { if (!d) return ""; var days = Math.ceil((new Date(d + "T00:00:00") - Date.now()) / 864e5); return days < 0 ? "bad" : days <= 14 ? "warn" : ""; };
  var money = function (c) { return c == null ? "" : "$" + (c / 100).toFixed(2).replace(/\.00$/, ""); };
  var sel = function (name, opts, cur, extra) { return '<select name="' + name + '" ' + (extra || "") + ">" + opts.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (o[0] === cur ? " selected" : "") + ">" + esc(o[1]) + "</option>"; }).join("") + "</select>"; };
  var STATUS_OPTS = Object.keys(STATUS).map(function (k) { return [k, STATUS[k]]; });

  var toastTimer;
  function notify(msg, kind) {
    var el = $("#note"); if (!el) return;
    el.innerHTML = '<div class="notice ' + (kind || "ok") + '" role="status">' + esc(msg) + "</div>";
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { el.innerHTML = ""; }, 6000);
  }
  var fail = function (e) { if (e.message !== "signed out") notify(e.message, "bad"); };

  /* ───────── shell ───────── */
  // The pilot card in the sidebar. Edit these two lines if the plan moves.
  var PILOT = { start: "2026-12-21", weeks: 10, payingGoal: 100 };
  var ICON = {
    home: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h5v-6h4v6h5V10"/>',
    pie: '<path d="M21 12A9 9 0 1 1 12 3v9z"/><path d="M15 3.5A9 9 0 0 1 20.5 9H15z"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6"/><circle cx="17.5" cy="9" r="2.5"/><path d="M17 14.2c2.6.2 4.5 2 4.5 5.8"/>',
    chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>',
    sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    check: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M9 12l2 2 4-4"/>',
    card: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 10h18"/>',
    trend: '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
    funnel: '<path d="M3 4h18l-7 9v6l-4 2v-8z"/>',
    again: '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/>',
    doc: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1"/>',
    down: '<path d="M12 3v12M7 10l5 5 5-5M4 21h16"/>',
    bell: '<path d="M6 9a6 6 0 1 1 12 0c0 6 2 7.5 2 7.5H4S6 15 6 9z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>'
  };
  var svg = function (k, cls) { return '<svg class="' + (cls || "ic") + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICON[k] + "</svg>"; };
  var PAGES = {
    dashboard: ["Dashboard", "grid"], launch: ["Launch checklist", "check"], billing: ["Billing", "card"],
    growth: ["Growth", "trend"], funnel: ["Funnel", "funnel"], retention: ["Retention", "again"],
    members: ["Members", "users"], formation: ["Formation", "doc"], referrals: ["Referrals", "link"],
    support: ["Support", "chat"], followups: ["Follow-ups", "clock"], import: ["Import", "down"]
  };
  var AREAS = [
    { id: "home", name: "Home", color: "#7C5CFC", icon: "home", groups: [["Overview", ["dashboard", "launch"]], ["Money", ["billing"]]] },
    { id: "insights", name: "Insights", color: "#F5A524", icon: "pie", groups: [["Review", ["growth", "funnel", "retention"]]] },
    { id: "people", name: "People", color: "#3B8DFF", icon: "users", groups: [["Audience", ["members"]], ["Formation", ["formation"]], ["Partners", ["referrals"]]] },
    { id: "inbox", name: "Inbox", color: "#17B26A", icon: "chat", groups: [["Messages", ["support", "followups"]]] },
    { id: "setup", name: "Setup", color: "#8794A8", icon: "sliders", groups: [["Data", ["import"]]] }
  ];
  var areaOf = function (page) { return AREAS.filter(function (a) { return a.groups.some(function (g) { return g[1].indexOf(page) >= 0; }); })[0] || AREAS[0]; };
  var counts = null;
  var countFor = function (page) {
    if (!counts) return 0;
    return { support: counts.support_open, followups: counts.followups_open, formation: counts.formation_open, launch: counts.launch_open }[page] || 0;
  };
  function pilotHtml() {
    var c = counts, t = new Date(), s0 = new Date(PILOT.start + "T00:00:00"), days = Math.floor((t - s0) / 864e5);
    var wk = days < 0 ? "Starts " + s0.toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "Week " + Math.min(PILOT.weeks, Math.floor(days / 7) + 1) + " of " + PILOT.weeks;
    var row = function (label, n, goal) { return '<div class="pl-r"><span>' + label + "</span><b>" + (n == null ? "—" : n + " / " + goal) + '</b></div><i class="pl-bar"><u style="width:' + (n == null ? 0 : Math.min(100, Math.round(n / goal * 100))) + '%"></u></i>'; };
    return '<div class="pl-h"><span>Pilot</span><b>' + wk + "</b></div>" + row("Paying", c ? c.paying : null, PILOT.payingGoal) + row("Founding", c ? c.founders : null, c ? c.foundingLimit : 20);
  }
  function applyCounts() {
    document.querySelectorAll("[data-bd]").forEach(function (el) { var n = countFor(el.getAttribute("data-bd")); el.textContent = n || ""; el.hidden = !n; });
    var p = $("#pilot"); if (p) p.innerHTML = pilotHtml();
    var dot = $("#belldot"); if (dot) dot.hidden = !(counts && counts.support_open);
  }
  async function loadCounts() { try { counts = await api("GET", "/counts"); applyCounts(); } catch (e) { /* the badges are a convenience; the page still works */ } }
  var pageLink = function (k, active) { return '<a class="si" href="#/' + k + '"' + (k === active ? ' aria-current="page"' : "") + ">" + svg(PAGES[k][1]) + "<span>" + PAGES[k][0] + '</span><em class="bd" data-bd="' + k + '" hidden></em></a>'; };
  function shell(active, body) {
    var ar = areaOf(active), initials = ((session.email || "?").replace(/[^a-z0-9]/gi, "").slice(0, 2) || "?").toUpperCase();
    var rail = AREAS.map(function (a) { return '<a class="rl' + (a.id === ar.id ? " on" : "") + '" style="--c:' + a.color + '" href="#/' + a.groups[0][1][0] + '" title="' + a.name + '" aria-label="' + a.name + '"' + (a.id === ar.id ? ' aria-current="true"' : "") + ">" + svg(a.icon) + "</a>"; }).join("");
    var side = ar.groups.map(function (g) { return '<div class="sg"><div class="sl">' + g[0] + "</div>" + g[1].map(function (k) { return pageLink(k, active); }).join("") + "</div>"; }).join("");
    var flat = AREAS.reduce(function (a, x) { return a.concat(x.groups.reduce(function (b, g) { return b.concat(g[1]); }, [])); }, []);
    app.innerHTML = '<div class="shell"><nav class="rail" aria-label="Areas"><a class="mark" href="#/dashboard" title="FileFirm Back Office" aria-label="Dashboard">F</a>' + rail +
      '<span class="gap"></span><a class="rl bellrl" href="#/support" title="Support inbox" aria-label="Support inbox">' + svg("bell") + '<i id="belldot" hidden></i></a><button class="avatar" data-act="signout" title="Sign out ' + esc(session.email || "") + '" aria-label="Sign out">' + esc(initials) + "</button></nav>" +
      '<aside class="side"><div class="brand">FileFirm<small>Back Office</small></div>' + side +
      '<div class="pilot" id="pilot">' + pilotHtml() + '</div><div class="who"><span>' + esc(session.email || "") + '</span><button class="link" data-act="signout">Sign out</button></div></aside>' +
      '<nav class="chips" aria-label="Pages">' + flat.map(function (k) { return '<a class="chip' + (k === active ? " on" : "") + '" href="#/' + k + '">' + PAGES[k][0] + '<em class="bd" data-bd="' + k + '" hidden></em></a>'; }).join("") + "</nav>" +
      '<main class="main"><header class="top"><div class="crumb">' + esc(ar.name) + " / <b>" + esc(PAGES[active][0]) + '</b></div>' +
      '<form class="gs" data-form="gsearch" role="search">' + svg("search") + '<input name="q" placeholder="Find a member" aria-label="Find a member"/></form></header>' +
      '<div class="sheet" id="sheet"><div id="note" aria-live="polite"></div>' + body + "</div></main></div>";
    applyCounts(); loadCounts();
  }

  /* ───────── password reset (Supabase emails land here with the token in the URL hash) ───────── */
  var resetToken = null;
  (function () {
    var h = location.hash || "";
    if (h.indexOf("access_token=") < 0 && h.indexOf("error_description=") < 0) return;
    var q = new URLSearchParams(h.replace(/^#\/?/, ""));
    try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {}   // keep the token out of the address bar and history
    if (q.get("access_token")) resetToken = q.get("access_token");
    else window.__resetErr = (q.get("error_description") || "That link did not work.").replace(/\+/g, " ");
  })();
  function renderReset(msg) {
    app.innerHTML = '<form class="login" data-form="reset"><div><div class="eyebrow">Admin only</div><h1>Choose a new password</h1></div>' +
      (msg ? '<div class="notice bad" role="alert">' + esc(msg) + "</div>" : "") +
      '<label class="f">New password (10 or more characters)<input name="password" type="password" autocomplete="new-password" minlength="10" required/></label>' +
      '<label class="f">Type it again<input name="again" type="password" autocomplete="new-password" minlength="10" required/></label>' +
      '<button class="btn" type="submit">Save password</button><p class="faint">After saving, you sign in with your email and this password.</p></form>';
  }

  function renderLogin(msg) {
    app.innerHTML = '<form class="login" data-form="login"><div><div class="eyebrow">Admin only</div><h1>FileFirm Back Office</h1></div>' +
      (msg ? '<div class="notice bad" role="alert">' + esc(msg) + "</div>" : "") +
      '<label class="f">Email<input name="email" type="email" autocomplete="username" required/></label>' +
      '<label class="f">Password<input name="password" type="password" autocomplete="current-password" required/></label>' +
      '<button class="btn" type="submit">Sign in</button><p class="faint">Only accounts on the admin list can enter. Everyone else is turned away by the server and the database.</p></form>';
  }

  /* ───────── views ───────── */
  var memberFilter = { q: "", status: "", plan: "", activity: "", founder: "" };


  var INCOME = { ads: "Ads", sponsor: "Sponsor", partner: "Partner", affiliate: "Affiliate", services: "Services", other: "Other" };
  var tile = function (label, value, sub) { return '<div class="card tile"><div class="faint">' + esc(label) + '</div><div class="n">' + esc(value) + "</div>" + (sub ? '<div class="faint">' + esc(sub) + "</div>" : "") + "</div>"; };
  var bars = function (rows, fmt) {
    var max = Math.max.apply(null, rows.map(function (r) { return r.v; }).concat([1]));
    return rows.map(function (r) { return '<div class="hb"><span>' + esc(r.label) + '</span><span class="track"><i style="width:' + Math.round((r.v / max) * 100) + '%"></i></span><span class="num">' + esc(fmt(r.v)) + "</span></div>"; }).join("");
  };
  var monthLabel = function (ym) { var p = ym.split("-"); return MON[+p[1] - 1] + " " + p[0].slice(2); };
  var usd = function (c) { return "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 }); };

  async function viewDashboard() {
    shell("dashboard", '<div class="eyebrow">At a glance</div><h1>Dashboard</h1><p class="lede">Real numbers only. Subscription figures come from Stripe; everything else is income you record yourself.</p><div id="d"><p class="faint">Loading…</p></div>');
    try {
      var d = await api("GET", "/revenue"), m = d.members;
      var paying = d.subscriptions.filter(function (x) { return x.plan !== "free"; });
      var payN = paying.reduce(function (a, x) { return a + x.n; }, 0), mrr = paying.reduce(function (a, x) { return a + (x.mrr_cents || 0); }, 0);
      var unpriced = paying.reduce(function (a, x) { return a + x.unpriced; }, 0);
      var stripeNote = !d.stripeConfigured
        ? '<div class="notice">Stripe is not connected yet, so there are no subscription figures. They appear here once it is connected (see the Billing tab). Nothing is estimated in the meantime.</div>'
        : (d.pricesSynced === 0 ? '<div class="notice">Stripe is connected but no prices have been synced yet. Open Billing and press “Sync plans from Stripe”.</div>' : "");
      var months = d.signups.map(function (r) { return { label: monthLabel(r.month), v: r.n }; });
      var incMonths = {}; d.incomeByMonth.forEach(function (r) { incomeAdd(incMonths, r.month, r.cents); });
      var incRows = Object.keys(incMonths).sort().map(function (k) { return { label: monthLabel(k), v: incMonths[k] }; });
      var typeRows = d.incomeByType.map(function (r) { return { label: INCOME[r.source_type] || r.source_type, v: r.cents }; });
      var today = new Date(); var iso = today.getFullYear() + "-" + String(today.getMonth() + 1).padStart(2, "0") + "-" + String(today.getDate()).padStart(2, "0");
      $("#d").innerHTML = stripeNote +
        '<div class="grid">' + tile("Members", m.total, m.new30 + " joined in the last 30 days") + tile("Active in the last 7 days", m.active7, "texted or used the bot") + tile("Active in the last 30 days", m.active30) +
        tile("Paying subscribers", d.stripeConfigured ? payN : "—", d.stripeConfigured ? "active or trialing, from Stripe" : "needs Stripe") +
        tile("Subscription run-rate", d.stripeConfigured && d.pricesSynced ? usd(Math.round(mrr)) + "/mo" : "—", d.stripeConfigured ? (unpriced ? unpriced + " subscriber(s) on a price not synced yet" : "estimate: active subscriptions × price") : "needs Stripe") +
        tile("Income recorded this month", usd(d.incomeThisMonth), "ads, sponsors, partners and more") + tile("Founding spots used", d.founding.used + " of " + d.founding.limit, "free access you gave; not counted as revenue") + "</div>" +
        '<div class="two section"><div class="card"><h2>New members by month</h2>' + (months.length ? bars(months, String) : '<div class="empty">No signups yet.</div>') + "</div>" +
        '<div class="card"><h2>Income recorded by month</h2>' + (incRows.length ? bars(incRows, usd) : '<div class="empty">Nothing recorded yet. Add your first entry below.</div>') + "</div></div>" +
        '<div class="two section"><div class="card"><h2>Income by source · last 6 months</h2>' + (typeRows.length ? bars(typeRows, usd) : '<div class="empty">Nothing recorded yet.</div>') + "</div>" +
        '<div class="card"><h2>Subscribers by plan</h2>' + (d.stripeConfigured && d.subscriptions.length ? '<div class="tw"><table><thead><tr><th>Plan</th><th>Subscribers</th><th>Run-rate</th></tr></thead><tbody>' + d.subscriptions.map(function (x) { return "<tr><td>" + esc(PLAN[x.plan] || x.plan) + "</td><td>" + x.n + "</td><td>" + (x.mrr_cents ? usd(Math.round(x.mrr_cents)) + "/mo" : "—") + "</td></tr>"; }).join("") + "</tbody></table></div>" : '<div class="empty">No active subscriptions yet.</div>') + "</div></div>" +
        '<div class="section"><h2>Record income</h2><p class="faint" style="margin-bottom:10px">For money that does not come through Stripe, such as an ad payout or a sponsor. Subscription payments are picked up from Stripe, so do not enter those here.</p>' +
        '<form class="card row" data-form="income"><label class="f">Date received<input name="entry_date" type="date" value="' + iso + '" required/></label><label class="f">Amount ($)<input name="amount" inputmode="decimal" placeholder="250" size="9" required/></label>' +
        '<label class="f">Type' + sel("source_type", Object.keys(INCOME).map(function (k) { return [k, INCOME[k]]; }), "sponsor") + '</label><label class="f grow">Who it came from<input name="source_name" placeholder="e.g. Acme newsletter"/></label><label class="f grow">Note<input name="note" placeholder="optional"/></label><button class="btn" type="submit">Add</button></form></div>' +
        '<div class="section"><h2>Recent income entries</h2>' + (d.entries.length ? '<div class="tw"><table><thead><tr><th>Date</th><th>Type</th><th>From</th><th>Amount</th><th>Note</th><th></th></tr></thead><tbody>' + d.entries.map(function (e) { return "<tr><td>" + fdate(e.entry_date) + "</td><td>" + esc(INCOME[e.source_type] || e.source_type) + "</td><td>" + esc(e.source_name || "—") + "</td><td>" + usd(e.amount_cents) + '</td><td class="wrap">' + esc(e.note || "") + '</td><td><button class="btn ghost small" data-act="delincome" data-id="' + esc(e.id) + '">Remove</button></td></tr>'; }).join("") + "</tbody></table></div>" : '<div class="empty">No entries yet.</div>') + "</div>";
    } catch (e) { fail(e); }
  }
  function incomeAdd(o, k, v) { o[k] = (o[k] || 0) + v; }


  function lastActive(v) {
    if (!v) return pill("Never", "bad");
    var days = Math.floor((Date.now() - new Date(v)) / 864e5);
    return pill(days <= 0 ? "Today" : days === 1 ? "Yesterday" : days + " days ago", days <= 7 ? "ok" : days <= 30 ? "" : "warn");
  }
  var pct = function (a, b) { return b ? Math.round((a / b) * 100) + "%" : "—"; };
  async function loadInsights() {
    var el = $("#ins"); if (!el) return;
    try {
      var d = await api("GET", "/members/insights"), t = d.totals;
      if (!$("#ins")) return;
      var list = function (rows, label) { return rows.length ? bars(rows.map(function (r) { return { label: label ? label(r.k) : r.k, v: r.n }; }), String) : '<div class="empty">No data yet.</div>'; };
      var steps = d.stuckSteps.length ? d.stuckSteps.map(function (r) { return { k: "Step " + (r.k || 0), n: r.n }; }) : [];
      $("#ins").innerHTML = '<div class="grid">' + tile("Active members", t.active30, pct(t.active30, t.total) + " texted in the last 30 days") + tile("Inactive members", t.inactive, "30+ days quiet, or never texted") +
        tile("Active this week", t.active7, "texted in the last 7 days") + tile("Finished setup", t.finished, pct(t.finished, t.total) + " answered all 12 questions") + tile("Average time as a member", t.avg_days + " days", "from real signup dates") + "</div>";
      $("#ins2").innerHTML = '<details class="section"><summary class="h2s">More about your members</summary><div class="two" style="margin-top:12px"><div class="card"><h3>Plans</h3>' + list(d.plan, function (k) { return PLAN[k] || k; }) + '</div><div class="card"><h3>Where they signed up</h3>' + list(d.source) + "</div>" +
        '<div class="card"><h3>States</h3>' + list(d.states) + '</div><div class="card"><h3>Business type</h3>' + list(d.entity) + "</div>" +
        '<div class="card"><h3>Registration status</h3>' + list(d.registration, function (k) { return STATUS[k] || k; }) + '</div><div class="card"><h3>Where unfinished setups stopped</h3>' + (steps.length ? list(steps) : '<div class="empty">Everyone has finished setup.</div>') + "</div></div>" +
        '<div class="card" style="margin-top:14px"><h3>Do people keep coming back? (by month they joined)</h3>' + (d.cohorts.length ? '<div class="tw"><table><thead><tr><th>Joined</th><th>Members</th><th>Active in last 30 days</th><th>Share</th></tr></thead><tbody>' + d.cohorts.map(function (r) { return "<tr><td>" + monthLabel(r.month) + "</td><td>" + r.joined + "</td><td>" + r.still_active + "</td><td>" + pct(r.still_active, r.joined) + "</td></tr>"; }).join("") + "</tbody></table></div>" : '<div class="empty">No members yet.</div>') + "</div>" +
        (d.quietPaying.length ? '<div class="card" style="margin-top:14px"><h3>Paying but quiet for 30+ days</h3><div class="tw"><table><tbody>' + d.quietPaying.map(function (r) { return '<tr class="click" tabindex="0" data-act="open" data-phone="' + esc(r.phone) + '"><td>' + esc(r.first_name || r.phone) + '</td><td>' + esc(PLAN[r.plan] || r.plan) + "</td><td>" + lastActive(r.last_active) + "</td></tr>"; }).join("") + "</tbody></table></div></div>" : "") +
        "</details>";
    } catch (e) { fail(e); }
  }


  async function viewFunnel() {
    shell("funnel", '<div class="eyebrow">Where do signups come from?</div><h1>Funnel</h1><p class="lede">Each row is a way people found you. Link rows are referral codes (partners and members), Campaign rows come from tagged links, Direct rows are people who came in with no tag. Last 90 days.</p><div id="f"><p class="faint">Loading…</p></div>');
    try {
      var d = await api("GET", "/funnel"), t = d.totals;
      var pc = function (a, b) { return b ? Math.round((a / b) * 100) + "%" : "–"; };
      var rows = d.channels.map(function (r) { return "<tr><td><strong>" + esc(r.channel) + "</strong></td><td>" + r.signups + "</td><td>" + r.finished + " <span class=\"faint\">(" + pc(r.finished, r.signups) + ")</span></td><td>" + r.paying + " <span class=\"faint\">(" + pc(r.paying, r.signups) + ")</span></td></tr>"; }).join("");
      $("#f").innerHTML = '<div class="card"><div class="tw"><table><thead><tr><th>Channel</th><th>Signed up</th><th>Finished setup</th><th>Paying</th></tr></thead><tbody>' + (rows || '<tr><td colspan="4" class="faint">No signups in this period yet.</td></tr>') + '<tr><td><strong>All</strong></td><td>' + t.signups + "</td><td>" + t.finished + " <span class=\"faint\">(" + pc(t.finished, t.signups) + ")</span></td><td>" + t.paying + " <span class=\"faint\">(" + pc(t.paying, t.signups) + ")</span></td></tr></tbody></table></div></div>" +
        '<div class="card" style="margin-top:16px"><h2>Did the setup nudge help?</h2><p class="faint" style="margin:2px 0 8px">People who stalled in setup get one text after a day. This is how many of them finished afterward.</p><p>' + (t.nudged ? t.nudged_finished + " of " + t.nudged + " nudged members have finished setup (" + pc(t.nudged_finished, t.nudged) + "). Some may have finished anyway, so treat this as an upper bound." : "No one has been nudged yet.") + "</p></div>";
    } catch (e) { $("#f").innerHTML = '<div class="notice">Could not load the funnel: ' + esc(e.message) + "</div>"; }
  }

  async function viewGrowth() {
    shell("growth", '<div class="eyebrow">Is it growing?</div><h1>Growth</h1><p class="lede">Signups, paying members, cancellations and what you spent, month by month. Cost per customer needs the spend you enter below. Nothing is estimated: a number you cannot judge yet shows a dash.</p><div id="g"><p class="faint">Loading…</p></div>');
    try {
      var d = await api("GET", "/growth"), n = d.now, rows = d.months;
      var money = function (c) { return c == null ? "—" : usd(c); };
      var dash = function (v) { return v == null ? "—" : v; };
      var anyPaid = n.paying > 0 || rows.some(function (r) { return r.new_paying || r.canceled; });
      var thisM = rows[rows.length - 1], lastM = rows[rows.length - 2];
      var today = new Date(); var iso = today.getFullYear() + "-" + String(today.getMonth() + 1).padStart(2, "0") + "-" + String(today.getDate()).padStart(2, "0");
      var notes = (d.needsSql ? '<div class="notice">Spend and the daily run-rate history need one SQL file first (20261214000100_growth.sql). Everything else below already works.</div>' : "") +
        (!d.stripeConfigured ? '<div class="notice">Stripe is not connected yet, so paying members and run-rate show zero. That is real, not a guess. Free founding members are not counted as paying.</div>' : "") +
        (d.stripeConfigured && d.eventsSince ? '<p class="faint" style="margin-bottom:12px">Paying history is rebuilt from Stripe events recorded since ' + esc(fdate(d.eventsSince)) + '. Months before that show a dash because they cannot be judged.</p>' : "");
      var tiles = '<div class="grid">' + tile("Paying members", n.paying, "active or trialing, from Stripe") +
        tile("Monthly run-rate (MRR)", d.stripeConfigured ? usd(n.mrr_cents) : "—", n.unpriced ? n.unpriced + " paying member(s) on a price not synced yet" : "active subscriptions × price") +
        tile("Churn last month", lastM && lastM.churn_pct != null ? lastM.churn_pct + "%" : "—", lastM && lastM.churn_pct != null ? lastM.canceled + " of " + lastM.paying_start + " paying members left" : "needs paying members at the start of the month") +
        tile("Cost per paying customer", thisM.cost_per_paying_cents != null ? usd(thisM.cost_per_paying_cents) : "—", thisM.cost_per_paying_cents != null ? "this month: " + usd(thisM.spend_cents) + " ÷ " + thisM.new_paying + " new" : "needs spend and a new paying member this month") + "</div>";
      var tbl = '<div class="tw"><table><thead><tr><th>Month</th><th>Signed up</th><th>Finished setup</th><th>New paying</th><th>Canceled</th><th>Paying at end</th><th>Churn</th><th>Spend</th><th>Per signup</th><th>Per paying</th></tr></thead><tbody>' +
        rows.slice().reverse().map(function (r) { return "<tr><td><strong>" + monthLabel(r.month) + "</strong></td><td>" + r.signups + "</td><td>" + r.finished + " <span class=\"faint\">(" + pct(r.finished, r.signups) + ")</span></td><td>" + dash(r.new_paying) + "</td><td>" + dash(r.canceled) + "</td><td>" + dash(r.paying_end) + "</td><td>" + (r.churn_pct == null ? "—" : r.churn_pct + "%") + "</td><td>" + (r.spend_cents ? usd(r.spend_cents) : "—") + "</td><td>" + money(r.cost_per_signup_cents) + "</td><td>" + money(r.cost_per_paying_cents) + "</td></tr>"; }).join("") + "</tbody></table></div>";
      // Run-rate trend: the last snapshot of each month. It only starts the day this page was first opened after the SQL ran.
      var perMonth = {}; (d.snapshots || []).forEach(function (s0) { perMonth[s0.snap_date.slice(0, 7)] = s0; });
      var mrrRows = Object.keys(perMonth).sort().map(function (k) { return { label: monthLabel(k), v: perMonth[k].mrr_cents }; });
      var trend = d.needsSql ? "" : '<div class="card section"><h2>Run-rate by month</h2><p class="faint" style="margin:2px 0 8px">One reading is saved each day you open this page. History builds from the first day, so a single bar is normal at the start.</p>' + (mrrRows.length && anyPaid ? bars(mrrRows, usd) : '<div class="empty">' + (anyPaid ? "Collecting. Open this page again tomorrow." : "No paying members yet, so the run-rate is $0.") + "</div>") + "</div>";
      var form = d.needsSql ? "" : '<div class="section"><h2>Record spend</h2><p class="faint" style="margin-bottom:10px">Money you spent to find customers: ads, events, a directory listing, a tool you pay for only to get signups. Your own time is not counted.</p>' +
        '<form class="card row" data-form="spend"><label class="f">Date<input name="spend_date" type="date" value="' + iso + '" required/></label><label class="f">Amount ($)<input name="amount" inputmode="decimal" placeholder="50" size="9" required/></label>' +
        '<label class="f grow">Where<input name="channel" placeholder="e.g. Facebook ads"/></label><label class="f grow">Note<input name="note" placeholder="optional"/></label><button class="btn" type="submit">Add</button></form></div>' +
        '<div class="section"><h2>Recent spend</h2>' + (d.spendEntries.length ? '<div class="tw"><table><thead><tr><th>Date</th><th>Where</th><th>Amount</th><th>Note</th><th></th></tr></thead><tbody>' + d.spendEntries.map(function (e) { return "<tr><td>" + fdate(e.spend_date) + "</td><td>" + esc(e.channel || "—") + "</td><td>" + usd(e.amount_cents) + "</td><td class=\"wrap\">" + esc(e.note || "") + '</td><td><button class="btn ghost" data-act="delspend" data-id="' + esc(e.id) + '">Remove</button></td></tr>'; }).join("") + "</tbody></table></div>" : '<div class="empty">Nothing recorded yet.</div>') + "</div>";
      $("#g").innerHTML = notes + tiles + '<div class="card section"><h2>Month by month</h2><p class="faint" style="margin:2px 0 8px">Paying at end is worked back from today using the cancellations and new subscriptions Stripe reported. Churn is canceled ÷ paying at the start of that month.</p>' + tbl + "</div>" + trend + form;
    } catch (e) { fail(e); }
  }

  async function viewRetention() {
    shell("retention", '<div class="eyebrow">Are people staying?</div><h1>Retention</h1><p class="lede">Five checks that show where you are losing members, so you can act early. Anything that needs history says so rather than guessing.</p><div id="r"><p class="faint">Loading…</p></div>');
    try {
      var d = await api("GET", "/retention"), q = d.quiet, sb = d.subscriptions;
      var started = d.funnel[0] ? d.funnel[0].n : 0;
      var worst = null; for (var i = 1; i < d.funnel.length; i++) { var drop = d.funnel[i - 1].n - d.funnel[i].n; if (!worst || drop > worst.drop) worst = { drop: drop, from: d.funnel[i - 1].step, to: d.funnel[i].step }; }
      var since = d.activityTrackedSince ? fdate(d.activityTrackedSince) : null;
      var box = function (n, title, ask, body) { return '<div class="card" style="margin-bottom:16px"><div class="eyebrow">Check ' + n + '</div><h2>' + title + '</h2><p class="faint" style="margin:2px 0 12px">' + ask + "</p>" + body + "</div>"; };
      var people = function (rows, cols) { return '<div class="tw"><table><tbody>' + rows.map(function (r) { return '<tr class="click" tabindex="0" data-act="open" data-phone="' + esc(r.phone) + '"><td><strong>' + esc(r.first_name || r.phone) + "</strong></td>" + cols(r) + "</tr>"; }).join("") + "</tbody></table></div>"; };
      var c1 = started ? bars(d.funnel.map(function (f) { return { label: "Q" + f.step, v: f.n }; }), String) + '<p style="margin-top:10px">' + (worst && worst.drop > 0 ? "Biggest drop-off: between question " + worst.from + " and " + worst.to + " (" + worst.drop + " " + (worst.drop === 1 ? "person" : "people") + " stopped there). " : "") + esc(d.funnel[11].n) + " of " + esc(started) + " finished all 12.</p>" : '<div class="empty">No one has started setup yet.</div>';
      var c2 = '<div class="grid">' + tile("Quiet 14+ days", q.d14, "of those who finished setup") + tile("Quiet 30+ days", q.d30) + tile("Quiet 60+ days", q.d60) + "</div>" +
        '<h3 style="margin-top:14px">Slipping away now (14–30 days quiet) — worth a personal nudge</h3>' + (d.goingQuiet.length ? people(d.goingQuiet, function (r) { return "<td>" + esc(PLAN[r.plan] || "Free") + "</td><td>" + lastActive(r.last_active) + "</td>"; }) : '<div class="empty">No one is in this window right now.</div>');
      var c3 = '<div class="grid">' + tile("Opted out (STOP) now", d.optedOut, pct(d.optedOut, d.total) + " of all members") + "</div>" +
        (since ? '<h3 style="margin-top:14px">STOP and START by month <span class="faint">(counted since ' + esc(since) + ")</span></h3>" + (d.optMonths.length ? '<div class="tw"><table><thead><tr><th>Month</th><th>Said STOP</th><th>Came back (START)</th></tr></thead><tbody>' + d.optMonths.map(function (r) { return "<tr><td>" + monthLabel(r.month) + "</td><td>" + r.stops + "</td><td>" + r.starts + "</td></tr>"; }).join("") + "</tbody></table></div>" : '<div class="empty">No STOP or START since tracking began.</div>') : '<p class="faint" style="margin-top:10px">Month-by-month history starts once activity tracking is switched on (it needs the activity-log SQL file). The current total above is accurate now.</p>');
      var hasSubs = sb.active + sb.scheduled_to_cancel + sb.payment_trouble + sb.canceled > 0;
      var c4 = hasSubs ? '<div class="grid">' + tile("Active subscribers", sb.active) + tile("Set to cancel", sb.scheduled_to_cancel, "will end at period end") + tile("Payment trouble", sb.payment_trouble, "past due or unpaid") + tile("Canceled", sb.canceled) + "</div>" +
        (d.cancelMonths.length ? '<h3 style="margin-top:14px">Cancellations by month</h3><div class="tw"><table><tbody>' + d.cancelMonths.map(function (r) { return "<tr><td>" + monthLabel(r.month) + "</td><td>" + r.n + "</td></tr>"; }).join("") + "</tbody></table></div>" : "") +
        (d.atRisk.length ? '<h3 style="margin-top:14px">Most at risk — reach out first</h3>' + people(d.atRisk, function (r) { return "<td>" + esc(PLAN[r.plan] || r.plan) + "</td><td>" + pill(r.cancel_at_period_end ? "Set to cancel" : r.subscription_status, "warn") + "</td><td>" + (r.current_period_end ? "period ends " + fdate(r.current_period_end) : "") + "</td>"; }) : "")
        : '<div class="empty">No paid subscriptions yet, so there is nothing to cancel. This fills in once Stripe is connected and people subscribe.</div>';
      var cb = d.comeBack;
      var c5 = cb.eligible ? '<div class="grid">' + tile("Came back after week one", pct(cb.returned, cb.eligible), cb.returned + " of " + cb.eligible + " members who joined after tracking began and are 2+ weeks in") + "</div>"
        : '<div class="notice">' + (since ? "Tracking began " + esc(since) + ". The first answer appears once someone who joined after that day has been a member for 2 weeks." : "Activity tracking is not switched on yet, so there is no history to judge from. Run the activity-log SQL file, and the bot will start recording from the next text.") + "</div>";
      $("#r").innerHTML = box(1, "Where do people give up during setup?", "Each bar is how many people reached that question. A big step down means that question is losing people.", c1) +
        box(2, "Who has gone quiet?", "Members who finished setup, then stopped texting.", c2) +
        box(3, "Who is opting out?", "People who replied STOP. They can no longer be reached by text.", c3) +
        box(4, "Are paying members cancelling?", "Subscribers at risk of leaving, from Stripe.", c4) +
        box(5, "Do people come back after their first week?", "The clearest sign that FileFirm is useful beyond the signup.", c5);
    } catch (e) { fail(e); }
  }

  async function viewMembers() {
    shell("members", '<div class="eyebrow">Directory</div><h1>Members</h1><p class="lede">Everyone who has signed up. Join date is the real signup date and never changes; business start date is separate.</p>' +
      '<div id="ins"></div><form class="row" data-form="memberfilter"><input class="grow" name="q" type="search" placeholder="Search name, phone, email or business" value="' + esc(memberFilter.q) + '" aria-label="Search members"/>' +
      sel("status", [["", "Any registration status"]].concat(STATUS_OPTS), memberFilter.status, 'aria-label="Registration status"') +
      sel("activity", [["", "All members"], ["active", "Active (texted in 30 days)"], ["inactive", "Inactive (30+ days or never)"]], memberFilter.activity, 'aria-label="Activity"') +
      sel("plan", [["", "Any plan"], ["free", "Free"], ["filefirm", "FileFirm"], ["pro", "Pro"]], memberFilter.plan, 'aria-label="Plan"') + sel("founder", [["", "Everyone"], ["1", "Founders only"]], memberFilter.founder, 'aria-label="Founders"') +
      '<button class="btn" type="submit">Search</button></form><div id="list" class="section" style="margin-top:18px"><p class="faint">Loading…</p></div><div id="ins2"></div>');
    loadInsights();
    try {
      var qs = "?q=" + encodeURIComponent(memberFilter.q) + "&status=" + memberFilter.status + "&plan=" + memberFilter.plan + "&activity=" + memberFilter.activity + (memberFilter.founder ? "&founder=1" : "");
      var d = await api("GET", "/members" + qs);
      if (!d.members.length) { $("#list").innerHTML = '<div class="empty">' + (d.total ? "No members match that search." : "No members yet. They appear here as people sign up.") + "</div>"; return; }
      $("#list").innerHTML = '<p class="faint" style="margin-bottom:8px">Showing ' + d.members.length + " of " + d.total + '</p><div class="tw"><table><thead><tr>' +
        ["Name", "Phone", "Email", "Joined", "Member for", "Business started", "Last active", "Setup", "Registration", "Next due", "Last verified", "Plan", "Subscription"].map(function (h) { return "<th>" + h + "</th>"; }).join("") + "</tr></thead><tbody>" +
        d.members.map(function (m) {
          return '<tr class="click" tabindex="0" data-act="open" data-phone="' + esc(m.phone) + '"><td><strong>' + esc(m.first_name || "—") + "</strong>" + (m.business_name ? '<div class="faint">' + esc(m.business_name) + "</div>" : "") + "</td><td>" + esc(m.phone) + "</td><td>" + esc(m.email || "—") +
            "</td><td>" + fdate(m.created_at) + "</td><td>" + memberFor(m.membership_days) + "</td><td>" + fdate(m.business_start_date) + "</td><td>" + lastActive(m.last_active) + "</td><td>" + (m.onboarding_step >= 12 ? pill("Finished", "ok") : pill("Step " + (m.onboarding_step || 0) + " of 12", "warn")) + "</td><td>" + pill(STATUS[m.registration_status] || m.registration_status, STATUS_CLS[m.registration_status]) +
            "</td><td>" + (m.next_due_date ? pill(fdate(m.next_due_date), dueCls(m.next_due_date)) : "—") + "</td><td>" + fdate(m.last_verified_at) + "</td><td>" + esc(PLAN[m.plan] || m.plan || "Free") + (m.plan_source === "comp" ? " " + pill("Founder", "ok") : "") +
            "</td><td>" + (m.subscription_status ? pill(m.subscription_status, m.subscription_status === "active" || m.subscription_status === "trialing" ? "ok" : "warn") : '<span class="faint">none</span>') + "</td></tr>";
        }).join("") + "</tbody></table></div>";
    } catch (e) { fail(e); }
  }

  function foundingCard(m, d) {
    d = d || {};
    if (m.plan_source === "comp") {
      var sent = d.founderMessageSentAt;
      return '<div class="card"><h2>Founder ' + pill("Founder", "ok") + '</h2><p>Free FileFirm access that you gave' + (m.comp_until ? " until <strong>" + fdate(m.comp_until) + "</strong>" : ", with no end date") + ". It does not count as revenue.</p>" +
        (m.comp_note ? '<p class="faint wrap">' + esc(m.comp_note) + "</p>" : "") +
        '<h3 style="margin-top:14px">Founder message</h3><p class="faint">What this member receives by text:</p><div class="code" style="white-space:pre-wrap;margin:8px 0">' + esc(d.founderMessage || "") + "</div>" +
        '<div class="row"><button class="btn small" type="button" data-act="sendfounder" data-phone="' + esc(m.phone) + '"' + (d.canText ? "" : " disabled") + ">" + (sent ? "Send it again" : "Send founder message") + '</button><button class="btn ghost small" type="button" data-act="copy" data-text="' + esc(d.founderMessage || "") + '">Copy text</button>' +
        (sent ? '<span class="faint">Last sent ' + fdate(sent) + "</span>" : '<span class="faint">Not sent yet</span>') + (d.canText ? "" : '<span class="faint">Texting is not set up on the server.</span>') + "</div>" +
        '<div style="margin-top:14px"><button class="btn ghost small" type="button" data-act="revokefounding" data-phone="' + esc(m.phone) + '">Remove founder access</button></div></div>';
    }
    return '<form class="card" data-form="founding" data-phone="' + esc(m.phone) + '" style="display:grid;gap:10px"><h2>Founder access</h2><p class="faint">Make this member a Founder: free FileFirm access that uses one of your limited founding spots. Removing it frees the spot.</p>' +
      '<label class="f">Ends on (optional)<input name="until" type="date"/></label><label class="f">Note (optional)<input name="note" placeholder="Why or who"/></label><div><button class="btn small" type="submit">Make a Founder</button></div></form>';
  }
  function docsCard(d) {
    var list = d.docList || [];
    if (!list.length) return '<div class="card"><h2>Filed documents</h2><p class="faint">Nothing filed yet. Photos they text in appear here.</p></div>';
    var KIND = { receipt: "Receipt", invoice: "Invoice", mail: "Mail", tax: "Tax", legal: "Legal", insurance: "Insurance", bank: "Bank", license: "License", other: "Document", unreadable: "Unreadable" };
    return '<div class="card"><h2>Filed documents <span class="faint">(' + d.documents + ')</span></h2><div class="tw"><table><thead><tr><th>Filed</th><th>What</th><th>Amount</th><th>Due</th></tr></thead><tbody>' + list.map(function (x) {
      return "<tr><td>" + fdate(x.created_at) + "</td><td class=\"wrap\">" + esc(KIND[x.kind] || x.kind || "Document") + (x.needs_review ? " " + pill("Review", "warn") : "") +
        (x.vendor ? '<div class="faint">' + esc(x.vendor) + "</div>" : "") + (x.summary ? '<div class="faint">' + esc(x.summary) + "</div>" : "") + "</td><td>" + (x.amount_cents != null ? usd(x.amount_cents) : "") + "</td><td>" + (x.due_date ? fdate(x.due_date) : "") + "</td></tr>";
    }).join("") + "</tbody></table></div></div>";
  }
  function deadlinesCard(m, d) {
    var list = d.deadlines || [];
    var rows = list.length ? '<div class="tw"><table><tbody>' + list.map(function (x) {
      return '<tr><td class="wrap"><strong>' + esc(x.title) + "</strong>" + (x.status === "pending" ? " " + pill("Waiting for YES", "warn") : "") + '<div class="faint">' + fdate(x.due_date) + (x.amount_cents != null ? " · " + usd(x.amount_cents) : "") + (x.kind ? " · " + esc(x.kind) : "") + "</div></td><td>" +
        (x.status === "pending" ? "" : sel("dstatus", [["open", "Open"], ["done", "Done"], ["dismissed", "Dismissed"]], x.status, 'data-act="dlstatus" data-id="' + esc(x.id) + '" data-phone="' + esc(m.phone) + '" aria-label="Status of ' + esc(x.title) + '"')) + "</td></tr>";
    }).join("") + "</tbody></table></div>" : '<p class="faint">No deadlines yet. Ones found in filed documents appear here after the member replies YES.</p>';
    return '<div class="card"><h2>Deadlines</h2><p class="faint" style="margin-bottom:8px">Reminders text at 9am Eastern, 30, 7 and 1 day before.</p>' + rows +
      '<form class="row" data-form="deadline" data-phone="' + esc(m.phone) + '" style="margin-top:12px"><input name="title" placeholder="e.g. Pay credit card" aria-label="Deadline title"/><input name="due_date" type="date" aria-label="Due date"/><input name="amount_dollars" placeholder="$" size="6" inputmode="decimal" aria-label="Amount in dollars"/><button class="btn small" type="submit">Add</button></form></div>';
  }
  async function viewMember(phone) {
    shell("members", '<p class="faint">Loading…</p>');
    try {
      var d = await api("GET", "/members/" + encodeURIComponent(phone)), m = d.member;
      var link = location.origin + "/?ref=" + m.referral_code;
      var field = function (n, label, type, v) { return '<label class="f">' + label + '<input name="' + n + '" type="' + type + '" value="' + esc(v || "") + '"/></label>'; };
      var inv = d.invitees.length ? '<div class="tw"><table><thead><tr><th>Invited</th><th>How</th><th>Plan</th><th>Rewards (decided by you)</th></tr></thead><tbody>' + d.invitees.map(function (i) {
        return '<tr><td><a href="#/members/' + encodeURIComponent(i.invitee_phone) + '">' + esc(i.first_name || i.invitee_phone) + '</a><div class="faint">' + esc(i.invitee_phone) + "</div></td><td>" + pill(i.source === "manual" ? "Added by you" : "Referral link") + (i.note ? '<div class="faint wrap">' + esc(i.note) + "</div>" : "") + "</td><td>" + esc(PLAN[i.plan] || "Free") + (i.subscription_status ? '<div class="faint">' + esc(i.subscription_status) + "</div>" : "") +
          '</td><td class="wrap">' + (i.rewards.length ? i.rewards.map(function (w) { return pill(w.status + (w.amount_cents != null ? " · " + money(w.amount_cents) : "") + (w.reward_type ? " · " + w.reward_type : ""), w.status === "granted" ? "ok" : w.status === "declined" ? "bad" : "warn"); }).join(" ") : '<span class="faint">No reward decided</span>') +
          '<form class="row" data-form="reward" data-ref="' + esc(i.referral_id) + '" style="margin-top:8px">' + sel("status", [["pending", "Pending"], ["qualified", "Qualified"], ["granted", "Granted"], ["declined", "Declined"]], "pending", 'aria-label="Reward status"') +
          '<input name="reward_type" placeholder="What (e.g. credit)" size="14" aria-label="Reward type"/><input name="dollars" placeholder="$" size="5" inputmode="decimal" aria-label="Amount in dollars"/><button class="btn small" type="submit">Add</button></form></td></tr>';
      }).join("") + "</tbody></table></div>" : '<div class="empty">Nobody has signed up through this member yet.</div>';
      var fu = d.followups.length ? '<div class="tw"><table><tbody>' + d.followups.map(function (f) {
        return '<tr><td class="wrap">' + esc(f.note || f.kind) + '<div class="faint">' + esc(f.kind) + (f.due_date ? " · due " + fdate(f.due_date) : "") + "</div></td><td>" +
          sel("fstatus", [["open", "Open"], ["waiting", "Waiting"], ["done", "Done"], ["dismissed", "Dismissed"]], f.status, 'data-act="fustatus" data-id="' + esc(f.id) + '" aria-label="Follow-up status"') + "</td></tr>";
      }).join("") + "</tbody></table></div>" : '<div class="empty">No follow-ups.</div>';

      shell("members", '<p><a href="#/members">← All members</a></p><div class="spread"><div><div class="eyebrow">Member</div><h1>' + esc(m.first_name || m.phone) + '</h1><p class="faint">' + esc(m.phone) + (m.email ? " · " + esc(m.email) : "") + "</p></div>" +
        '<div class="row">' + pill(STATUS[m.registration_status], STATUS_CLS[m.registration_status]) + pill(PLAN[m.plan] || "Free") + (m.plan_source === "comp" ? pill("Founder", "ok") : "") + "</div></div>" +
        '<div class="two section"><form class="card" data-form="member" data-phone="' + esc(m.phone) + '" style="display:grid;gap:12px"><h2>Record</h2>' +
        '<dl class="kv"><dt>Joined</dt><dd>' + fdate(m.created_at) + ' <span class="faint">— the real signup date; never edited</span></dd><dt>Member for</dt><dd>' + memberFor(m.membership_days) + '</dd><dt>Last verified</dt><dd>' + fdate(m.last_verified_at) + ' <button class="link" type="button" data-act="verify" data-phone="' + esc(m.phone) + '">Mark verified today</button></dd></dl>' +
        field("first_name", "First name", "text", m.first_name) + field("email", "Email", "email", m.email) + field("business_name", "Business name", "text", m.business_name) +
        '<div class="row">' + field("state", "State", "text", m.state) + field("entity_type", "Entity type", "text", m.entity_type) + "</div>" +
        '<div class="row">' + field("business_start_date", "Business started", "date", m.business_start_date) + field("next_due_date", "Next due date", "date", m.next_due_date) + "</div>" +
        '<label class="f">Registration status' + sel("registration_status", STATUS_OPTS, m.registration_status) + "</label>" +
        '<label class="f">Your notes<textarea name="admin_notes">' + esc(m.admin_notes || "") + '</textarea></label><div><button class="btn" type="submit">Save changes</button></div></form>' +

        '<div style="display:grid;gap:18px;align-content:start">' + foundingCard(m, d) + deadlinesCard(m, d) + docsCard(d) + '<div class="card"><h2>Billing</h2><dl class="kv"><dt>Plan</dt><dd>' + esc(PLAN[m.plan] || "Free") + "</dd><dt>Subscription</dt><dd>" + esc(m.subscription_status || "none") + (m.cancel_at_period_end ? " (ends at period end)" : "") + "</dd><dt>Stripe price</dt><dd>" + esc(m.price_id || "—") + "</dd><dt>Current period ends</dt><dd>" + fdate(m.current_period_end) + "</dd></dl>" +
        '<form class="row" data-form="stripelink" data-phone="' + esc(m.phone) + '" style="margin-top:12px"><input class="grow" name="stripe_customer_id" placeholder="Stripe customer id (cus_…)" value="' + esc(m.stripe_customer_id || "") + '" aria-label="Stripe customer id"/><button class="btn small" type="submit">Link</button></form></div>' +
        '<div class="card"><h2>Referrals</h2><p class="faint">Their personal link — a signup through it is recorded here, but never counts as a reward on its own.</p><div class="row" style="margin:8px 0 14px"><input class="grow" readonly value="' + esc(link) + '" aria-label="Referral link"/><button class="btn small" data-act="copy" data-text="' + esc(link) + '">Copy</button></div>' +
        "<h3>Invited by</h3><p>" + (d.invitedBy ? '<a href="#/members/' + encodeURIComponent(d.invitedBy.inviter_phone) + '">' + esc(d.invitedBy.first_name || d.invitedBy.inviter_phone) + "</a> " + pill(d.invitedBy.source === "manual" ? "Added by you" : "Referral link") : '<span class="faint">No one on record.</span>') + "</p>" +
        '<form class="row" data-form="invitedby" data-invitee="' + esc(m.phone) + '" style="margin-top:8px"><input class="grow" name="inviter_phone" placeholder="Recommended by (phone)" aria-label="Inviter phone"/><input name="note" placeholder="Note" aria-label="Note"/><button class="btn small" type="submit">' + (d.invitedBy ? "Reassign" : "Add") + "</button></form></div></div></div>" +
        '<div class="section"><h2>People they invited</h2>' + inv + '</div><div class="section"><h2>Registration follow-ups</h2>' + fu +
        '<form class="row" data-form="followup" data-phone="' + esc(m.phone) + '" style="margin-top:12px"><input class="grow" name="note" placeholder="What needs following up?" aria-label="Follow-up note"/><input name="due_date" type="date" aria-label="Due date"/><button class="btn small" type="submit">Add follow-up</button></form></div>');
    } catch (e) { fail(e); }
  }

  async function viewFollowups() {
    shell("followups", '<div class="eyebrow">Registration</div><h1>Follow-ups</h1><p class="lede">Open items to check on, oldest due first.</p><div id="list"><p class="faint">Loading…</p></div>');
    try {
      var d = await api("GET", "/followups");
      $("#list").innerHTML = d.followups.length ? '<div class="tw"><table><thead><tr><th>Member</th><th>What</th><th>Due</th><th>Status</th></tr></thead><tbody>' + d.followups.map(function (f) {
        var closed = f.status === "done" || f.status === "dismissed";
        return "<tr><td><a href=\"#/members/" + encodeURIComponent(f.member_phone) + '">' + esc(f.first_name || f.member_phone) + '</a><div class="faint">' + esc(f.business_name || "") + '</div></td><td class="wrap">' + esc(f.note || f.kind) + "</td><td>" + (f.due_date ? pill(fdate(f.due_date), closed ? "" : dueCls(f.due_date)) : "—") + "</td><td>" +
          sel("fstatus", [["open", "Open"], ["waiting", "Waiting"], ["done", "Done"], ["dismissed", "Dismissed"]], f.status, 'data-act="fustatus" data-id="' + esc(f.id) + '" aria-label="Status"') + "</td></tr>";
      }).join("") + "</tbody></table></div>" : '<div class="empty">No follow-ups yet. Add them from a member\'s profile.</div>';
    } catch (e) { fail(e); }
  }

  async function viewSupport() {
    shell("support", '<div class="eyebrow">Members</div><h1>Support</h1><p class="lede">Questions members send by text or from their dashboard. Your reply is texted to them from the Cadence number. You can also answer from your phone by texting <b>#number your answer</b> to Cadence.</p><div id="list"><p class="faint">Loading…</p></div>');
    try {
      var d = await api("GET", "/support");
      $("#list").innerHTML = (!d.sendConfigured ? '<div class="notice bad">Texting is not set up on the server, so replies cannot be sent from here.</div>' : "") +
        (d.threads.length ? d.threads.map(function (t) {
          return '<div class="card"><h3><a href="#/members/' + encodeURIComponent(t.phone) + '">' + esc(t.first_name || t.phone) + "</a> " + (t.open ? pill(t.open + " waiting", "warn") : pill("Answered", "ok")) + '</h3><div class="faint">' + esc(t.business_name || "") + " " + esc(t.phone) + "</div>" +
            '<div style="margin:10px 0">' + t.messages.map(function (m) { return '<div style="margin:6px 0"><b>' + (m.direction === "in" ? esc(t.first_name || "Member") : "You") + '</b> <span class="faint">#' + esc(m.id) + " · " + esc(m.channel) + " · " + esc(new Date(m.created_at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })) + '</span><div style="white-space:pre-wrap">' + esc(m.body) + "</div></div>"; }).join("") + "</div>" +
            '<form class="row" data-form="supportreply" data-phone="' + esc(t.phone) + '"><input class="grow" name="body" maxlength="1000" placeholder="Write a reply (sent by text)" aria-label="Reply to ' + esc(t.first_name || t.phone) + '"/><button class="btn" type="submit">Send</button>' + (t.open ? '<button class="btn ghost" type="button" data-act="closesupport" data-phone="' + esc(t.phone) + '">Mark answered</button>' : "") + "</form></div>";
        }).join("") : '<div class="empty">No support messages yet.</div>');
    } catch (e) { fail(e); }
  }

  async function viewReferrals() {
    shell("referrals", '<div class="eyebrow">Growth</div><h1>Referrals</h1><p class="lede">A signup through someone\'s link is recorded here automatically. Whether it earns a reward is only ever your decision, made per referral.</p>' +
      '<form class="card row" data-form="newref"><h3 style="width:100%">Add a referral from outside the link</h3><input name="inviter_phone" placeholder="Recommended by (phone)" aria-label="Inviter phone"/><input name="invitee_phone" placeholder="Person who joined (phone)" aria-label="Invitee phone"/><input class="grow" name="note" placeholder="Note (e.g. met at the market)" aria-label="Note"/><button class="btn" type="submit">Add referral</button></form>' +
      '<div class="section" id="list"><p class="faint">Loading…</p></div>');
    try {
      var d = await api("GET", "/referrals");
      $("#list").innerHTML = d.referrals.length ? '<div class="tw"><table><thead><tr><th>Invited by</th><th>Who joined</th><th>How</th><th>Their plan</th><th>Reward</th><th></th></tr></thead><tbody>' + d.referrals.map(function (r) {
        return '<tr><td><a href="#/members/' + encodeURIComponent(r.inviter_phone) + '">' + esc(r.inviter_name || r.inviter_phone) + '</a></td><td><a href="#/members/' + encodeURIComponent(r.invitee_phone) + '">' + esc(r.invitee_name || r.invitee_phone) + "</a><div class=\"faint\">" + fdate(r.created_at) + "</div></td><td>" + pill(r.source === "manual" ? "Added by you" : "Referral link") + (r.note ? '<div class="faint">' + esc(r.note) + "</div>" : "") + "</td><td>" + esc(PLAN[r.invitee_plan] || "Free") + "</td><td>" +
          (r.rewards.length ? r.rewards.map(function (w) { return pill(w.status + (w.amount_cents != null ? " · " + money(w.amount_cents) : "") + (w.reward_type ? " · " + w.reward_type : ""), w.status === "granted" ? "ok" : w.status === "declined" ? "bad" : "warn"); }).join(" ") : '<span class="faint">None decided</span>') +
          '</td><td><button class="btn ghost small" data-act="delref" data-id="' + esc(r.id) + '">Remove</button></td></tr>';
      }).join("") + "</tbody></table></div><p class=\"faint\" style=\"margin-top:8px\">To decide a reward, open the inviter's profile.</p>" : '<div class="empty">No referrals yet.</div>';
    } catch (e) { fail(e); }
  }

  async function viewBilling() {
    shell("billing", '<div class="eyebrow">Stripe</div><h1>Billing</h1><p class="lede">What Stripe has told us about each member\'s plan. Read-only here: changes happen in Stripe and arrive by webhook.</p><div id="b"><p class="faint">Loading…</p></div>');
    try {
      var d = await api("GET", "/billing");
      var plans = d.plans.length ? '<div class="tw"><table><thead><tr><th>Stripe price</th><th>Name</th><th>Amount</th><th>Counts as</th></tr></thead><tbody>' + d.plans.map(function (p) {
        return "<tr><td><code>" + esc(p.price_id) + "</code>" + (p.active ? "" : ' <span class="faint">(inactive)</span>') + "</td><td>" + esc(p.nickname || "—") + "</td><td>" + (p.amount_cents != null ? money(p.amount_cents) + (p.interval && p.interval !== "one_time" ? " / " + esc(p.interval) : "") : "—") + "</td><td>" +
          sel("plan_key", [["", "Not mapped"], ["free", "Free"], ["filefirm", "FileFirm"], ["pro", "FileFirm Pro"]], p.plan_key || "", 'data-act="mapplan" data-id="' + esc(p.price_id) + '" aria-label="Plan for ' + esc(p.price_id) + '"') + "</td></tr>";
      }).join("") + "</tbody></table></div>" : '<div class="empty">No plans synced yet. Once your Stripe account has prices, press “Sync plans from Stripe”.</div>';
      var counts = d.byPlan.length ? '<div class="grid">' + d.byPlan.map(function (r) { return '<div class="card"><div class="faint">' + esc(PLAN[r.plan] || r.plan) + " · " + esc(r.subscription_status) + '</div><div style="font:600 28px var(--serif)">' + r.n + "</div></div>"; }).join("") + "</div>" : '<div class="empty">No members yet.</div>';
      var probs = d.problemEvents.length ? '<div class="tw"><table><thead><tr><th>When</th><th>Event</th><th>Problem</th></tr></thead><tbody>' + d.problemEvents.map(function (e) { return "<tr><td>" + fdate(e.received_at) + "</td><td>" + esc(e.type) + '</td><td class="wrap">' + pill(e.status, "bad") + " " + esc(e.detail || "") + "</td></tr>"; }).join("") + "</tbody></table></div><p class=\"faint\" style=\"margin-top:8px\">Fix an unmatched customer by pasting its cus_… id into the right member's Billing box.</p>" : '<div class="empty">Nothing unmatched.</div>';
      $("#b").innerHTML = (d.stripeConfigured ? '<div class="notice ok">Stripe webhook is configured. Add this endpoint in Stripe: <code>' + esc(location.origin) + "/webhooks/stripe</code></div>" : '<div class="notice">Stripe is not connected yet. Set STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET on the server, then add <code>' + esc(location.origin) + "/webhooks/stripe</code> in Stripe. Nothing below is invented in the meantime.</div>") +
        '<div class="spread"><h2>Plans &amp; prices</h2><button class="btn" data-act="syncplans"' + (d.stripeConfigured ? "" : " disabled") + ">Sync plans from Stripe</button></div>" + plans +
        '<div class="section"><h2>Members by plan and status</h2>' + counts + '</div><div class="section"><h2>Events that need a look</h2>' + probs + '</div><p class="faint section">Events received so far: ' + d.eventsReceived + "</p>";
    } catch (e) { fail(e); }
  }

  var SNIPPET = "(()=>{const d={};for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);d[k]=localStorage.getItem(k)}const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(d,null,2)],{type:'application/json'}));a.download='filefirm-backoffice-export.json';a.click()})()";
  var importPayload = null, importName = "";
  function viewImport() {
    importPayload = null;
    shell("import", '<div class="eyebrow">Bring your old entries over</div><h1>Import</h1><p class="lede">Moves the entries saved in your old browser-based Back Office into the database. It only fills blanks: existing members, their signup dates and anything you have already set are never overwritten, and the untouched original file is kept.</p>' +
      '<div class="two"><div class="card"><h2>1 · Export from the old page</h2><p class="faint" style="margin-bottom:10px">Browsers keep these entries separately for each website, so this has to run on the old page itself. Open it, press F12 (or ⌥⌘I on a Mac), choose Console, paste this, press Enter. A file downloads.</p><div class="code" id="snip">' + esc(SNIPPET) + '</div><div style="margin-top:10px"><button class="btn small" data-act="copy" data-text="' + esc(SNIPPET) + '">Copy</button></div></div>' +
      '<div class="card" style="display:grid;gap:12px;align-content:start"><h2>2 · Choose the file</h2><input id="file" type="file" accept=".json,application/json,.txt" aria-label="Exported file"/><label class="f">…or paste its contents<textarea id="paste" placeholder="Paste exported JSON here"></textarea></label><div class="row"><button class="btn" data-act="preview">Preview (changes nothing)</button><button class="btn" id="commit" data-act="commit" disabled>Import</button></div></div></div><div id="result" class="section"></div>');
  }
  function showPreview(d, committed) {
    var s = d.summary;
    var t = function (rows, cols) { return rows.length ? '<div class="tw"><table><thead><tr>' + cols.map(function (c) { return "<th>" + c[0] + "</th>"; }).join("") + "</tr></thead><tbody>" + rows.map(function (r) { return "<tr>" + cols.map(function (c) { return '<td class="wrap">' + esc(c[1](r)) + "</td>"; }).join("") + "</tr>"; }).join("") + "</tbody></table></div>" : ""; };
    $("#result").innerHTML = '<div class="notice ' + (committed ? "ok" : "") + '">' + (committed ? "Imported. " : "Preview only — nothing has been changed. ") + s.recordsFound + " entries found · " + s.willCreate + (committed ? " members created" : " new members") + " · " + s.willUpdate + (committed ? " members filled in" : " existing members get blanks filled") + " · " + s.unchanged + " already up to date · " + s.skipped + " skipped · " + s.conflicts + " differences kept as they are" + (s.duplicatesInFile ? " · " + s.duplicatesInFile + " duplicate rows merged" : "") + ".</div>" +
      (d.creates && d.creates.length ? "<h3>New members</h3>" + t(d.creates, [["Phone", function (r) { return r.phone; }], ["Name", function (r) { return r.first_name || ""; }], ["Joined", function (r) { return r.joined || "today"; }], ["Business started", function (r) { return r.business_start_date || ""; }]]) : "") +
      (d.updates && d.updates.length ? '<h3 style="margin-top:14px">Blanks that will be filled</h3>' + t(d.updates, [["Phone", function (r) { return r.phone; }], ["Fills", function (r) { return Object.keys(r.fill).join(", "); }]]) : "") +
      (d.conflicts && d.conflicts.length ? '<h3 style="margin-top:14px">Different from what you already have (kept as is)</h3>' + t(d.conflicts, [["Phone", function (r) { return r.phone; }], ["Field", function (r) { return r.field; }], ["Kept", function (r) { return r.kept; }], ["File says", function (r) { return r.imported; }]]) : "") +
      (d.skipped && d.skipped.length ? '<h3 style="margin-top:14px">Skipped</h3>' + t(d.skipped, [["Entry", function (r) { return r.sample || "(no name)"; }], ["Why", function (r) { return r.reason; }]]) : "");
  }

  async function viewLaunch() {
    shell("launch", '<div class="eyebrow">Before you go live</div><h1>Launch checklist</h1><p class="lede">Kept in the database, so it is the same on every device.</p><div id="list"><p class="faint">Loading…</p></div>');
    try {
      var d = await api("GET", "/launch");
      $("#list").innerHTML = '<div class="tw"><table><tbody>' + d.items.map(function (i) {
        return '<tr><td class="wrap"><strong>' + esc(i.title) + '</strong></td><td>' + sel("lstatus", [["todo", "To do"], ["in_progress", "In progress"], ["blocked", "Blocked"], ["done", "Done"]], i.status, 'data-act="lstatus" data-id="' + esc(i.id) + '" aria-label="Status of ' + esc(i.title) + '"') + "</td></tr>";
      }).join("") + "</tbody></table></div>";
    } catch (e) { fail(e); }
  }

  /* ───────── router ───────── */
  async function viewFormation() {
    shell("formation", '<p class="faint">Loading…</p>');
    try {
      var d = await api("GET", "/formation"), rows = d.rows || [];
      var intake = function (r) { var i = r.intake; if (typeof i === "string") { try { i = JSON.parse(i); } catch (e) { i = null; } } return i || {}; };
      var stage = function (r) { return r.fstatus === "filed" ? "filed" : (r.onboarding_step >= 20 && r.onboarding_step <= 25) ? "asking" : "ready"; };
      var by = { ready: [], asking: [], filed: [] }; rows.forEach(function (r) { by[stage(r)].push(r); });
      var table = function (list, empty, showAnswers) {
        if (!list.length) return '<div class="empty">' + empty + "</div>";
        return '<div class="tw"><table><thead><tr><th>Who</th><th>State</th><th>Company name</th>' + (showAnswers ? "<th>Owners</th><th>Run by</th><th>Registered agent</th><th>What it does</th>" : "<th>Progress</th>") + "<th>Asked</th></tr></thead><tbody>" + list.map(function (r) {
          var i = intake(r), nm = i.name || i.requestedName || r.business_name || "—";
          return '<tr class="click" tabindex="0" data-act="open" data-phone="' + esc(r.phone) + '"><td><strong>' + esc(r.first_name || r.phone) + '</strong><div class="faint">' + esc(r.phone) + "</div></td><td>" + esc(r.state || "—") + "</td><td class=\"wrap\">" + esc(nm) + (i.altName && i.altName !== "none" ? '<div class="faint">Backup: ' + esc(i.altName) + "</div>" : "") + "</td>" +
            (showAnswers ? '<td class="wrap">' + esc(i.owners || "—") + '</td><td class="wrap">' + esc(i.management || "—") + '</td><td class="wrap">' + esc(i.agent || "—") + '</td><td class="wrap">' + esc(i.purpose || "—") + "</td>" : "<td>" + pill("Question " + Math.max(1, r.onboarding_step - 19) + " of 6", "warn") + "</td>") + "<td>" + fdate(r.created_at) + "</td></tr>";
        }).join("") + "</tbody></table></div>";
      };
      $("#sheet").innerHTML = '<div id="note" aria-live="polite"></div><div class="eyebrow">Filing service</div><h1>Formation</h1><p class="lede">Everyone who asked you to form their company. The bot asks six questions by text. When they finish, they move to “Ready for you” and the same answers arrive in your Support inbox. Check the name is available, then text them the total price.</p>' +
        '<div class="grid">' + tile("Ready for you", by.ready.length, "answers are in, waiting on you") + tile("Answering questions", by.asking.length, "still in the six questions") + tile("Filed", by.filed.length, "marked filed") + "</div>" +
        '<div class="section"><h2>Ready for you</h2>' + table(by.ready, "No one is waiting. When someone finishes the questions they appear here.", true) + "</div>" +
        '<div class="section"><h2>Answering the questions</h2>' + table(by.asking, "No one is in the middle of the questions.", false) + "</div>" +
        (by.filed.length ? '<div class="section"><h2>Filed</h2>' + table(by.filed, "", true) + "</div>" : "");
    } catch (e) { fail(e); }
  }

  function route() {
    if (resetToken) return renderReset();
    if (!session) return renderLogin(window.__resetErr);
    var h = (location.hash || "#/dashboard").replace(/^#\//, "").split("/");
    var key = h[0];
    if (key === "members" && h[1]) return viewMember(decodeURIComponent(h[1]));
    ({ dashboard: viewDashboard, retention: viewRetention, funnel: viewFunnel, growth: viewGrowth, members: viewMembers, followups: viewFollowups, formation: viewFormation, support: viewSupport, referrals: viewReferrals, billing: viewBilling, import: viewImport, launch: viewLaunch }[key] || viewDashboard)();
  }
  window.addEventListener("hashchange", route);

  /* ───────── actions ───────── */
  var dollarsToCents = function (v) { v = String(v || "").trim().replace(/^\$/, ""); if (v === "") return null; var n = Math.round(parseFloat(v) * 100); return isNaN(n) ? NaN : n; };
  var formData = function (f) { var o = {}; new FormData(f).forEach(function (v, k) { o[k] = v; }); return o; };

  document.addEventListener("submit", async function (ev) {
    var f = ev.target.closest("[data-form]"); if (!f) return; ev.preventDefault();
    var kind = f.dataset.form, d = formData(f);
    try {
      if (kind === "reset") {
        if (d.password !== d.again) return renderReset("The two passwords do not match.");
        var rr = await raw("POST", "/set-password", { access_token: resetToken, password: d.password });
        if (!rr.ok) return renderReset((rr.data && rr.data.error) || "Could not save the password.");
        resetToken = null; setSession(null); location.hash = "#/dashboard"; renderLogin(); return;
      }
      if (kind === "login") {
        var r = await raw("POST", "/login", { email: d.email, password: d.password });
        if (!r.ok) return renderLogin((r.data && r.data.error) || "Sign-in failed.");
        setSession(r.data); location.hash = "#/dashboard"; return route();
      }
      if (kind === "gsearch") { memberFilter.q = d.q || ""; if (location.hash === "#/members") return route(); location.hash = "#/members"; return; }
      if (kind === "spend") { await api("POST", "/spend", d); await viewGrowth(); return notify("Spend recorded."); }
      if (kind === "income") { await api("POST", "/income", d); await viewDashboard(); return notify("Income recorded."); }
      if (kind === "memberfilter") { memberFilter = { q: d.q || "", status: d.status || "", plan: d.plan || "", activity: d.activity || "", founder: d.founder || "" }; return viewMembers(); }
      if (kind === "member") { await api("PATCH", "/members/" + encodeURIComponent(f.dataset.phone), d); await viewMember(f.dataset.phone); return notify("Saved."); }
      if (kind === "stripelink") { await api("PATCH", "/members/" + encodeURIComponent(f.dataset.phone) + "/stripe", d); await viewMember(f.dataset.phone); return notify("Stripe customer linked."); }
      if (kind === "founding") { await api("POST", "/members/" + encodeURIComponent(f.dataset.phone) + "/founding", { until: d.until || null, note: d.note || null }); await viewMember(f.dataset.phone); return notify("Member is now a Founder."); }
      if (kind === "deadline") { await api("POST", "/members/" + encodeURIComponent(f.dataset.phone) + "/deadlines", { title: d.title, due_date: d.due_date, amount_dollars: d.amount_dollars || null }); await viewMember(f.dataset.phone); return notify("Deadline added."); }
      if (kind === "followup") { await api("POST", "/members/" + encodeURIComponent(f.dataset.phone) + "/followups", { note: d.note, due_date: d.due_date || null }); await viewMember(f.dataset.phone); return notify("Follow-up added."); }
      if (kind === "invitedby") { await api("POST", "/referrals", { inviter_phone: d.inviter_phone, invitee_phone: f.dataset.invitee, note: d.note, replace: true }); await viewMember(f.dataset.invitee); return notify("Referral recorded."); }
      if (kind === "supportreply") { if (!(d.body || "").trim()) throw new Error("Write a reply first."); await api("POST", "/support/" + encodeURIComponent(f.dataset.phone) + "/reply", { body: d.body }); await viewSupport(); return notify("Reply sent by text."); }
      if (kind === "newref") { await api("POST", "/referrals", d); await viewReferrals(); return notify("Referral added."); }
      if (kind === "reward") {
        var cents = dollarsToCents(d.dollars); if (isNaN(cents)) throw new Error("Amount must be a number.");
        await api("POST", "/referrals/" + f.dataset.ref + "/rewards", { status: d.status, reward_type: d.reward_type, amount_cents: cents });
        return route();
      }
    } catch (e) { fail(e); }
  });

  document.addEventListener("change", async function (ev) {
    var t = ev.target, a = t.dataset && t.dataset.act; if (!a) return;
    try {
      if (a === "dlstatus") { await api("PATCH", "/deadlines/" + t.dataset.id, { status: t.value }); notify("Updated."); }
      if (a === "fustatus") { await api("PATCH", "/followups/" + t.dataset.id, { status: t.value }); notify("Updated."); }
      if (a === "mapplan") { await api("PATCH", "/billing/plans/" + encodeURIComponent(t.dataset.id), { plan_key: t.value || null }); notify("Price mapped."); }
      if (a === "lstatus") { await api("PATCH", "/launch/" + t.dataset.id, { status: t.value }); notify("Updated."); }
    } catch (e) { fail(e); }
  });

  document.addEventListener("click", async function (ev) {
    var el = ev.target.closest("[data-act]"); if (!el || el.tagName === "SELECT") return;
    var a = el.dataset.act;
    try {
      if (a === "signout") { setSession(null); return renderLogin(); }
      if (a === "delspend") { if (!confirm("Remove this spend entry?")) return; await api("DELETE", "/spend/" + el.dataset.id); await viewGrowth(); return notify("Removed."); }
      if (a === "delincome") { if (!confirm("Remove this income entry?")) return; await api("DELETE", "/income/" + el.dataset.id); await viewDashboard(); return notify("Removed."); }
      if (a === "open") { location.hash = "#/members/" + encodeURIComponent(el.dataset.phone); return; }
      if (a === "sendfounder") { if (!confirm("Text this member the founder message now?")) return; var again = el.textContent.indexOf("again") >= 0; await api("POST", "/members/" + encodeURIComponent(el.dataset.phone) + "/founding/message", { again: again }); await viewMember(el.dataset.phone); return notify("Founder message sent."); }
      if (a === "revokefounding") { if (!confirm("Remove founder access? They go back to the free plan.")) return; await api("DELETE", "/members/" + encodeURIComponent(el.dataset.phone) + "/founding"); await viewMember(el.dataset.phone); return notify("Founder access removed."); }
      if (a === "verify") { await api("PATCH", "/members/" + encodeURIComponent(el.dataset.phone), { verify: true }); await viewMember(el.dataset.phone); return notify("Marked verified today."); }
      if (a === "copy") { try { await navigator.clipboard.writeText(el.dataset.text); notify("Copied."); } catch (e) { notify("Select the text and copy it manually.", "bad"); } return; }
      if (a === "delref") { if (!confirm("Remove this referral? Any rewards attached to it are removed too.")) return; await api("DELETE", "/referrals/" + el.dataset.id); await viewReferrals(); return notify("Removed."); }
      if (a === "closesupport") { await api("POST", "/support/" + encodeURIComponent(el.dataset.phone) + "/close"); await viewSupport(); return notify("Marked answered."); }
      if (a === "syncplans") { var s = await api("POST", "/billing/sync-plans"); await viewBilling(); return notify("Synced " + s.synced + " prices from Stripe."); }
      if (a === "preview" || a === "commit") {
        var text = $("#paste").value.trim(), file = $("#file").files[0];
        if (file && !text) { text = await file.text(); importName = file.name; } else if (text) importName = "pasted";
        if (!text) throw new Error("Choose a file or paste its contents first.");
        var payload; try { payload = JSON.parse(text); } catch (e) { throw new Error("That is not valid JSON. Use the export snippet in step 1."); }
        if (a === "preview") { var p = await api("POST", "/import/preview", { payload: payload }); importPayload = payload; showPreview(p, false); $("#commit").disabled = !(p.summary.willCreate || p.summary.willUpdate); return; }
        var c = await api("POST", "/import/commit", { payload: payload, filename: importName }); showPreview(Object.assign({ creates: [], updates: [] }, c), true); $("#commit").disabled = true;
      }
    } catch (e) { fail(e); }
  });
  document.addEventListener("keydown", function (ev) { if (ev.key === "Enter" && ev.target.matches('tr[data-act="open"]')) ev.target.click(); });

  route();
})();
