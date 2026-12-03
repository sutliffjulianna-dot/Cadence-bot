-- FileFirm Back Office — ADDITIVE migration.
-- Safe to auto-apply: it never drops, renames or rewrites existing member data.
-- It does NOT turn on row-level security for members/documents (that is
-- supabase/manual/02_lockdown.sql, applied by hand AFTER the bot uses a server key).

begin;

-- ───────────────────────── 0. members must have a unique phone ─────────────────────────
do $$
begin
  if exists (select 1 from public.members group by phone having count(*) > 1) then
    raise exception 'members has duplicate phone numbers; resolve them before applying this migration';
  end if;
  if not exists (
    select 1 from pg_indexes
    where schemaname = 'public' and tablename = 'members'
      and indexdef ilike '%unique%(phone)%'
  ) then
    alter table public.members add constraint members_phone_unique unique (phone);
  end if;
end $$;

-- ───────────────────────── 1. new member columns ─────────────────────────
-- created_at (already exists) is the REAL signup date: membership length is computed from it.
-- business_start_date is a separate field and is never used for membership length.
alter table public.members
  add column if not exists business_start_date    date,
  add column if not exists registration_status    text not null default 'unknown',
  add column if not exists next_due_date          date,
  add column if not exists last_verified_at       timestamptz,
  add column if not exists referral_code          text,
  add column if not exists signup_ref_code        text,
  add column if not exists stripe_customer_id     text,
  add column if not exists stripe_subscription_id text,
  add column if not exists price_id               text,
  add column if not exists subscription_status    text,
  add column if not exists current_period_end     timestamptz,
  add column if not exists cancel_at_period_end   boolean,
  add column if not exists admin_notes            text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'members_registration_status_chk') then
    alter table public.members add constraint members_registration_status_chk
      check (registration_status in ('unknown','not_started','in_progress','registered','needs_follow_up'));
  end if;
end $$;

-- Best-effort: carry a parseable text registration_date into business_start_date.
-- The original column is left untouched.
create or replace function public.ff_try_date(t text) returns date
language plpgsql immutable as $$
begin
  if t is null or btrim(t) = '' then return null; end if;
  return btrim(t)::date;
exception when others then
  return null;
end $$;

update public.members
   set business_start_date = public.ff_try_date(registration_date::text)
 where business_start_date is null and registration_date is not null;

-- ───────────────────────── 2. referral codes ─────────────────────────
create or replace function public.ff_gen_referral_code() returns text
language plpgsql volatile as $$
declare c text;
begin
  loop
    c := upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8));
    exit when not exists (select 1 from public.members where referral_code = c);
  end loop;
  return c;
end $$;

do $$
declare r record;
begin
  for r in select phone from public.members where referral_code is null loop
    update public.members set referral_code = public.ff_gen_referral_code() where phone = r.phone;
  end loop;
end $$;

create unique index if not exists members_referral_code_key
  on public.members (referral_code) where referral_code is not null;
create unique index if not exists members_stripe_customer_key
  on public.members (stripe_customer_id) where stripe_customer_id is not null;

-- ───────────────────────── 3. admins ─────────────────────────
create table if not exists public.admins (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  email      text,
  created_at timestamptz not null default now()
);

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins a where a.user_id = auth.uid())
$$;

-- ───────────────────────── 4. referrals & rewards (separate on purpose) ─────────────────────────
-- A referral row records ONLY that a signup was attributed to an inviter.
-- Rewards live in their own table; nothing is ever created automatically.
create table if not exists public.referrals (
  id            uuid primary key default gen_random_uuid(),
  inviter_phone text not null references public.members (phone) on update cascade on delete cascade,
  invitee_phone text not null unique references public.members (phone) on update cascade on delete cascade,
  source        text not null default 'link' check (source in ('link','manual')),
  note          text,
  created_by    uuid,
  created_at    timestamptz not null default now(),
  check (inviter_phone <> invitee_phone)
);
create index if not exists referrals_inviter_idx on public.referrals (inviter_phone);

create table if not exists public.referral_rewards (
  id           uuid primary key default gen_random_uuid(),
  referral_id  uuid not null references public.referrals (id) on delete cascade,
  status       text not null default 'pending' check (status in ('pending','qualified','granted','declined')),
  reward_type  text,
  amount_cents integer check (amount_cents is null or amount_cents >= 0),
  note         text,
  decided_by   uuid,
  decided_at   timestamptz,
  created_at   timestamptz not null default now()
);
create index if not exists referral_rewards_ref_idx on public.referral_rewards (referral_id);

-- Attribute a signup automatically when the web form passes ?ref=CODE (stored in signup_ref_code).
create or replace function public.ff_members_before_insert() returns trigger
language plpgsql as $$
begin
  if new.referral_code is null then new.referral_code := public.ff_gen_referral_code(); end if;
  return new;
end $$;

create or replace function public.ff_members_after_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare inviter text;
begin
  if new.signup_ref_code is not null and btrim(new.signup_ref_code) <> '' then
    select m.phone into inviter from public.members m
     where upper(m.referral_code) = upper(btrim(new.signup_ref_code)) and m.phone <> new.phone
     limit 1;
    if inviter is not null then
      insert into public.referrals (inviter_phone, invitee_phone, source)
      values (inviter, new.phone, 'link')
      on conflict (invitee_phone) do nothing;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists ff_members_bi on public.members;
create trigger ff_members_bi before insert on public.members
  for each row execute function public.ff_members_before_insert();
drop trigger if exists ff_members_ai on public.members;
create trigger ff_members_ai after insert on public.members
  for each row execute function public.ff_members_after_insert();

-- ───────────────────────── 5. registration follow-ups ─────────────────────────
create table if not exists public.registration_followups (
  id           uuid primary key default gen_random_uuid(),
  member_phone text not null references public.members (phone) on update cascade on delete cascade,
  kind         text not null default 'registration' check (kind in ('registration','annual_report','tax','other')),
  status       text not null default 'open' check (status in ('open','waiting','done','dismissed')),
  due_date     date,
  note         text,
  created_by   uuid,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  completed_at timestamptz
);
create index if not exists followups_member_idx on public.registration_followups (member_phone);
create index if not exists followups_open_idx on public.registration_followups (status, due_date);

-- ───────────────────────── 6. Stripe ─────────────────────────
create table if not exists public.stripe_plans (
  price_id     text primary key,
  product_id   text,
  nickname     text,
  plan_key     text check (plan_key is null or plan_key in ('free','filefirm','pro')),
  interval     text,
  amount_cents integer,
  currency     text,
  active       boolean not null default true,
  synced_at    timestamptz not null default now()
);

create table if not exists public.stripe_events (
  event_id     text primary key,
  type         text not null,
  status       text not null default 'applied' check (status in ('applied','unmatched','ignored','error')),
  member_phone text,
  detail       text,
  received_at  timestamptz not null default now()
);

-- ───────────────────────── 7. launch checklist, imports, audit ─────────────────────────
create table if not exists public.launch_items (
  id         uuid primary key default gen_random_uuid(),
  title      text not null,
  status     text not null default 'todo' check (status in ('todo','in_progress','blocked','done')),
  notes      text,
  sort       integer not null default 0,
  updated_at timestamptz not null default now()
);
insert into public.launch_items (title, status, sort)
select t.title, t.status, t.sort from (values
  ('A2P 10DLC campaign approved',                  'in_progress', 1),
  ('Stripe account created, plans and prices set', 'todo',        2),
  ('Back Office admin account created',            'todo',        3),
  ('Database lockdown (manual/02_lockdown.sql) applied', 'todo',  4),
  ('Stripe webhook connected and tested',          'todo',        5),
  ('Referral link added to landing page and tested','todo',       6)
) as t(title, status, sort)
where not exists (select 1 from public.launch_items);

create table if not exists public.backoffice_imports (
  id         uuid primary key default gen_random_uuid(),
  filename   text,
  summary    jsonb,
  raw        jsonb not null,           -- the untouched payload, kept so nothing is ever lost
  created_by uuid,
  created_at timestamptz not null default now()
);

create table if not exists public.admin_audit (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default now(),
  admin_user uuid,
  action     text not null,
  target     text,
  detail     jsonb
);

-- ───────────────────────── 8. security: new tables are admin-only ─────────────────────────
do $$
declare t text;
begin
  foreach t in array array['admins','referrals','referral_rewards','registration_followups',
                           'stripe_plans','stripe_events','launch_items','backoffice_imports','admin_audit']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop policy if exists admin_all on public.%I', t);
    execute format('create policy admin_all on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())', t);
  end loop;
end $$;

-- Dormant until 02_lockdown.sql turns RLS on for members/documents:
drop policy if exists admin_all on public.members;
create policy admin_all on public.members for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
do $$
begin
  if to_regclass('public.documents') is not null then
    execute 'drop policy if exists admin_all on public.documents';
    execute 'create policy admin_all on public.documents for all to authenticated using (public.is_admin()) with check (public.is_admin())';
  end if;
end $$;

commit;
