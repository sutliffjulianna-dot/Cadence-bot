-- Funnel tracking: where signups come from, one nudge for stalled setups, and the last question we asked.
alter table public.members
  add column if not exists signup_utm        jsonb,
  add column if not exists signup_nudged_at  timestamptz,
  add column if not exists last_prompt       text;

create index if not exists members_nudge_idx on public.members (onboarding_step, last_active)
  where signup_nudged_at is null;
