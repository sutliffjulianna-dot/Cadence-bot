// Checks that an incoming webhook really came from Twilio (X-Twilio-Signature).
// Modes (env TWILIO_SIGNATURE_MODE): "log" (default: check and log, never block), "enforce" (block fakes), "off".
// Starting in log mode means a wrong URL guess can never take the bot down; switch to enforce once the logs show "valid".
const twilio = require("twilio");

const MODES = new Set(["off", "log", "enforce"]);
const modeFrom = (v) => (MODES.has(String(v || "").toLowerCase()) ? String(v).toLowerCase() : "log");

function candidateUrls(req, base, override) {
  const path = req.originalUrl || "/sms";
  const host = req.headers["x-forwarded-host"] || req.headers.host;
  const out = [override, base + path, `https://${host}${path}`, `http://${host}${path}`];
  return [...new Set(out.filter(Boolean))];
}

function createTwilioGuard({ authToken, mode, base = "https://getfilefirm.com", urlOverride = null, validate = twilio.validateRequest, log = console }) {
  const m = modeFrom(mode);
  return function twilioGuard(req, res, next) {
    if (m === "off") return next();
    if (!authToken) {
      log.warn("[twilio-sig] no auth token available, cannot check signatures");
      return m === "enforce" ? res.status(503).type("text/plain").send("") : next();
    }
    const sig = req.headers["x-twilio-signature"];
    let ok = false;
    if (typeof sig === "string" && sig) {
      try { ok = candidateUrls(req, base, urlOverride).some((u) => validate(authToken, sig, u, req.body || {})); } catch (_) { ok = false; }
    }
    if (ok) return next();
    log.warn(`[twilio-sig] INVALID or missing signature mode=${m} from=${String((req.body || {}).From || "?").slice(0, 20)} ip=${req.ip}`);
    if (m === "enforce") return res.status(403).type("text/plain").send("");
    next();
  };
}

module.exports = { createTwilioGuard, modeFrom };
