# Customer dashboard (folder design)

Static page at `/app/` — no build step, no dependencies. Separate from the founder Back Office.
Not linked from the public site, `noindex`, and **not connected to any real data or login yet**.

## What is real vs. demo
| Area | State |
|---|---|
| Design, folder tabs, routing, responsive layout | Real |
| Plans, limits, entitlements | Real — `config.js` (edit there; Stripe price IDs are `null` until configured) |
| Member data, documents, deadlines, money figures | **Demo or empty only** — `demo-data.js` is invented |
| "What works today" list on the Cadence page | Matches `index.js` today: SMS onboarding, photo → `documents` table, STOP/START/HELP/STATUS |
| Login, plan changes, bank connection, file open/download, in-app messaging, reminders | **Not built** — shown disabled or labelled "Needs backend" |

Never gated by plan (see `ALWAYS_AVAILABLE`): original documents, data export, account security,
account deletion, SMS opt-out.

## To go live (next steps, in order)
1. Member auth (e.g. Supabase Auth) so a page can know who is looking. Nothing here should ship publicly before this.
2. A `live` data adapter in `app.js` replacing `data()`:
   - My Firm ← `members` (`business_name`, `state`, `entity_type`, `registration_date`, `created_at`)
   - Files ← `documents` (`category`, `status`, `media_url`, `created_at`)
   - Plan ← Stripe subscription status (via webhook into `members.plan`)
3. Remove the **Design preview** bar in `index.html` (`data-preview-only`) and the `.preview-bar` handlers at the bottom of `app.js`.

## Brand assets
Uses `../brand.js` (`FF.iconSVG`) and `../cadence-contact.jpg` unmodified. The Cadence badge only crops the image's navy corners.
No wordmark file exists in the repo, so "FileFirm" beside the mark is plain text — swap in the approved lockup if there is one.
