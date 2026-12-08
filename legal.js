// Public Privacy Policy and Terms pages: /privacy and /terms.
const EMAIL = () => (/^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(process.env.SUPPORT_EMAIL || "") ? process.env.SUPPORT_EMAIL : "hello@getfilefirm.com");
const PHONE = "770-343-3911";
const UPDATED = "December 7, 2026";

function shell(title, active, body) {
  const e = EMAIL();
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${title} | FileFirm</title>
<meta name="description" content="${title} for FileFirm, the text-message business assistant."/>
<link rel="canonical" href="https://getfilefirm.com/${active}"/>
<link rel="icon" type="image/svg+xml" href="/favicon.svg"/>
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png"/>
<link rel="apple-touch-icon" href="/apple-touch-icon.png"/>
<meta name="theme-color" content="#071E3B"/>
<style>
*,*::before,*::after{box-sizing:border-box}
body{margin:0;font:16px/1.7 system-ui,-apple-system,"Segoe UI",Inter,sans-serif;color:#0E2644;background:#F4F6FA}
header{background:#071E3B;padding:16px 24px}header a{color:#fff;font-weight:700;font-size:20px;text-decoration:none}header span{color:#9CB7D9}
main{max-width:760px;margin:28px auto;padding:32px 28px;background:#fff;border:1px solid #E4E9F0;border-radius:16px}
h1{font-size:30px;line-height:1.2;margin:0 0 6px;color:#071E3B}h2{font-size:19px;margin:30px 0 6px;color:#071E3B}
p,li{color:#2B3C55}ul{padding-left:22px}.meta{color:#6B7A90;font-size:14px;margin-bottom:18px}
a{color:#1F6FE0}table{border-collapse:collapse;width:100%;margin:10px 0;font-size:15px}th,td{border:1px solid #E4E9F0;padding:8px 10px;text-align:left;vertical-align:top}th{background:#F4F6FA}
.note{background:#EBF3FF;border-radius:10px;padding:12px 14px;font-size:15px}
footer{max-width:760px;margin:0 auto 40px;padding:0 28px;color:#6B7A90;font-size:14px}
@media(max-width:600px){main{margin:0;border-radius:0;border:0;padding:22px 18px}}
</style></head><body>
<header><a href="/">File<span>Firm</span></a></header>
<main>${body.replace(/\{\{EMAIL\}\}/g, `<a href="mailto:${e}">${e}</a>`)}</main>
<footer><a href="/privacy">Privacy Policy</a> · <a href="/terms">Terms &amp; Conditions</a> · FileFirm is a product of JS Elizabeth &amp; Companies. Not legal or tax advice.</footer>
</body></html>`;
}

const PRIVACY = `<h1>Privacy Policy</h1>
<p class="meta">Last updated: ${UPDATED}</p>
<p><strong>FileFirm</strong> is operated by Julianna Sutliff (JS Elizabeth &amp; Companies). It helps small business owners keep track of filings, deadlines and records by text message (our assistant is called Cadence) and through an online dashboard. This policy explains what we collect, who helps us process it, and the choices you have.</p>

<h2>Information we collect</h2>
<ul>
<li><strong>Account details:</strong> your name, business name, state, business type, mobile phone number and the answers you give when you sign up at getfilefirm.com or text our number.</li>
<li><strong>Your messages:</strong> the texts you send to Cadence and the replies we send.</li>
<li><strong>Documents you send or upload:</strong> photos, PDFs and links to web pages, such as receipts, bills, mail and tax papers.</li>
<li><strong>What we read from them:</strong> the vendor, date, amount, due date and a one-line summary.</li>
<li><strong>Deadlines and tax payments</strong> you add or confirm, including notes and any proof you attach.</li>
<li><strong>Login codes:</strong> a one-time code is texted to you when you log in to your dashboard. We keep only a scrambled version of it, and it expires after 10 minutes.</li>
<li><strong>Plan and billing status.</strong> Payments are handled by Stripe. We never see or store your full card number.</li>
</ul>
<p class="note">Please do not send full Social Security numbers or bank or card account numbers. If a document you send contains them, we cannot remove them from the image for you.</p>

<h2>How we use your information</h2>
<p>We use your information to send the SMS business reminders and compliance alerts you ask for, file your documents, run your dashboard, provide support, take payment and keep the service secure. We do not sell your information, and we do not share your SMS opt-in data or personal information with third parties for marketing purposes. We do not use your information for advertising.</p>

<h2>Who helps us process it</h2>
<table>
<tr><th>Service</th><th>What it does for us</th></tr>
<tr><td>Twilio</td><td>Sends and receives your text messages and photos</td></tr>
<tr><td>Supabase</td><td>Stores your account data and your files in a private database and private file storage</td></tr>
<tr><td>Railway</td><td>Hosts the FileFirm application</td></tr>
<tr><td>Anthropic</td><td>Reads the photos and web pages you send so we can pull out the vendor, date, amount and due date</td></tr>
<tr><td>Stripe</td><td>Processes subscription payments</td></tr>
</table>
<p>These companies handle your information only to provide their service to us. We may also share information if the law requires it, or to protect the safety and rights of our members and the service.</p>

<h2>SMS messaging</h2>
<p>SMS messaging is optional. By providing your mobile number and opting in, you consent to receive SMS messages from FileFirm about your account, filings and deadlines. Message frequency varies (typically 2–8 messages per month, depending on your business deadlines and account activity). Message and data rates may apply. Reply <strong>STOP</strong> at any time to stop receiving messages, or <strong>HELP</strong> for help. Mobile information is not shared with third parties or affiliates for marketing or promotional purposes.</p>

<h2>How long we keep it</h2>
<p>We keep your information while your account is active. You can delete any document or tax payment record yourself in your dashboard, which also removes the file from our storage. If you cancel or ask us to delete your account, we delete your records within 30 days. Backups held by our providers may keep copies for a short time after that.</p>

<h2>Your choices</h2>
<p>You can see your documents and deadlines in your dashboard at getfilefirm.com/app, correct or delete them, ask for a copy of your information, or ask us to delete your account by emailing {{EMAIL}}. Reply STOP to end text messages.</p>

<h2>Security</h2>
<p>Your files are kept in private storage that only the FileFirm server can open, each member can see only their own records, and data is encrypted in transit. No system is perfectly secure, so we cannot promise absolute security.</p>

<h2>Children</h2>
<p>FileFirm is for business owners 18 and older and is not meant for children.</p>

<h2>Changes</h2>
<p>If we change this policy we will post the new date here, and tell you by text if the change is significant.</p>

<h2>Contact</h2>
<p>{{EMAIL}} | Cadence by text: ${PHONE} | FileFirm is a product of JS Elizabeth &amp; Companies.</p>`;

const TERMS = `<h1>Terms &amp; Conditions</h1>
<p class="meta">Last updated: ${UPDATED}</p>
<p><strong>FileFirm</strong> is operated by Julianna Sutliff (JS Elizabeth &amp; Companies). By texting Cadence or using the FileFirm website or dashboard you agree to these Terms. If you do not agree, do not use the service.</p>

<h2>The service</h2>
<p>FileFirm helps you keep records, track deadlines and get reminders. It reads photos and web pages you send using software, so what it reads can be wrong or incomplete. You are responsible for checking every date, amount and filing requirement before you rely on it.</p>

<h2>Not legal, tax or accounting advice</h2>
<p>FileFirm provides general business reminders for informational purposes only. We are not a law firm, CPA or tax preparer, and nothing we send is legal, tax or accounting advice. Reminders and deadlines may be late, missing or wrong. Tax estimates are for planning purposes only. Confirm tax and filing dates and payments with the IRS, your state or a licensed attorney or CPA. Marking a tax payment &ldquo;verified&rdquo; in your dashboard only records that you checked it yourself. FileFirm does not confirm payments with any tax authority.</p>

<h2>SMS terms</h2>
<p>FileFirm provides optional SMS business reminders via Cadence. SMS messaging is optional and not required to use the service. By providing your mobile number and opting in, you consent to receive SMS messages. Message frequency varies (typically 2–8 messages per month based on your business deadlines and account activity). Message and data rates may apply. Mobile carriers are not liable for delayed or undelivered messages.</p>
<p><strong>Opt out:</strong> reply <strong>STOP</strong> at any time to cancel SMS messages. After texting STOP you will receive one confirmation and no further messages will be sent. <strong>Help:</strong> reply <strong>HELP</strong> or contact {{EMAIL}}.</p>

<h2>Who can use it</h2>
<p>You must be 18 or older and use FileFirm for your business. Keep your phone secure: anyone with a login code texted to your number can see your dashboard.</p>

<h2>Plans and billing</h2>
<table>
<tr><th>Plan</th><th>Price</th></tr>
<tr><td>FileFirm</td><td>$29 per month</td></tr>
<tr><td>FileFirm Pro</td><td>$59 per month</td></tr>
</table>
<p>Paid subscriptions renew every month until you cancel. Payments are processed by Stripe. You can cancel at any time with the Manage billing button in your dashboard, or by contacting us at {{EMAIL}}, and your plan stays active until the end of the period you paid for.</p>

<h2>30-day refund</h2>
<p>If you are not satisfied, ask for a refund within 30 days of your first payment by emailing {{EMAIL}}, and we will refund that payment.</p>

<h2>Founding members</h2>
<p>The first 20 members receive FileFirm free for the period we tell you in writing. We may end a free founding plan if the account is misused, and we will tell you before we do.</p>

<h2>What you agree to</h2>
<p>You will send only documents you have the right to share. You will not use FileFirm for anything unlawful, try to access another member's records, or interfere with the service.</p>

<h2>Limits</h2>
<p>FileFirm is provided as is. It is a reminder and organization tool only. To the extent the law allows, we are not responsible for missed filings, penalties, late fees, tax liabilities or other losses that result from relying on FileFirm, and our total responsibility to you for any claim is limited to what you paid us in the 3 months before the claim. Some places do not allow these limits, so they may not apply to you.</p>

<h2>Ending the service</h2>
<p>You can stop at any time by cancelling and asking us to delete your records (see our <a href="/privacy">Privacy Policy</a>). We may suspend or end an account that breaks these Terms. We may change the service or these Terms, and will tell you by text if a change is significant.</p>

<h2>Privacy</h2>
<p>Your use of FileFirm is also governed by our <a href="/privacy">Privacy Policy</a>.</p>

<h2>Governing law</h2>
<p>These Terms are governed by the laws of the state where FileFirm's operator is based, without regard to conflict-of-law rules.</p>

<h2>Contact</h2>
<p>{{EMAIL}} | Cadence by text: ${PHONE} | FileFirm is a product of JS Elizabeth &amp; Companies.</p>`;

function mountLegal(app) {
  const page = (title, key, body) => (req, res) => { res.set("Cache-Control", "public, max-age=300"); res.type("html").send(shell(title, key, body)); };
  app.get("/privacy", page("Privacy Policy", "privacy", PRIVACY));
  app.get("/terms", page("Terms & Conditions", "terms", TERMS));
  app.get(["/privacy-policy", "/privacy-policy/"], (req, res) => res.redirect(301, "/privacy"));
  app.get(["/terms-and-conditions", "/terms-conditions", "/terms-of-service"], (req, res) => res.redirect(301, "/terms"));
}
module.exports = { mountLegal, shell, PRIVACY, TERMS };
