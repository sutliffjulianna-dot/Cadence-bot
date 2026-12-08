(function () {
  "use strict";
  var form = document.getElementById("textlink"), msg = document.getElementById("msg"), buy = document.getElementById("buy");
  function say(t, bad) { msg.textContent = t; msg.className = "msg" + (bad ? " bad" : ""); }
  function post(path, body) {
    return fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}), credentials: "same-origin" })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.error || "Something went wrong."); return j; }); });
  }
  // Already logged in to the dashboard? Go straight to checkout, no texting needed.
  fetch("/app/api/me", { credentials: "same-origin" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (me) {
    if (!me || !me.member) return;
    var paid = me.access && me.access.paid;
    if (paid) { buy.innerHTML = '<a class="btn ghost" href="/app/">You\'re on ' + (me.member.plan === "pro" ? "FileFirm Pro" : "FileFirm") + ". Manage billing</a>"; return; }
    buy.innerHTML = '<button class="btn" id="go" type="button">Subscribe</button><div class="msg" id="msg" role="status" aria-live="polite"></div>';
    msg = document.getElementById("msg");
    document.getElementById("go").onclick = function () {
      this.disabled = true; say("Opening checkout…");
      post("/app/api/billing/checkout", { plan: "filefirm" }).then(function (j) { location.href = j.url; }).catch(function (e) { say(e.message, true); document.getElementById("go").disabled = false; });
    };
  }).catch(function () {});
  if (form) form.addEventListener("submit", function (e) {
    e.preventDefault();
    var btn = form.querySelector("button"); btn.disabled = true; say("Sending…");
    post("/billing/text-link", { phone: form.phone.value }).then(function (j) { say(j.message); }).catch(function (err) { say(err.message, true); }).then(function () { btn.disabled = false; });
  });
  var pro = document.getElementById("buypro");
  if (pro) pro.addEventListener("click", function () {
    post("/app/api/billing/checkout", { plan: "pro" }).then(function (j) { location.href = j.url; }).catch(function () { location.href = "#"; say("Log in to your dashboard first, or text UPGRADE to Cadence.", true); });
  });
})();
