-- FileFirm Back Office: growth dashboard. Additive and re-runnable. Touches no existing rows.
-- growth_spend: money you spent to get customers (ads, events, tools), entered by hand, used for cost per customer.
-- growth_snapshots: one row per day of paying members and monthly run-rate, so the MRR trend builds up from now on.
begin;

create table if not exists public.growth_spend (
  id           uuid primary key default gen_random_uuid(),
  spend_date   date not null,
  amount_cents integer not null check (amount_cents > 0 and amount_cents <= 100000000),
  channel      text,
  note         text,
  created_by   uuid,
  created_at   timestamptz not null default now()
);
create index if not exists growth_spend_date_idx on public.growth_spend (spend_date desc);

create table if not exists public.growth_snapshots (
  snap_date  date primary key,
  paying     integer not null default 0,
  mrr_cents  integer not null default 0,
  members    integer not null default 0,
  taken_at   timestamptz not null default now()
);

alter table public.growth_spend enable row level security;
alter table public.growth_snapshots enable row level security;
revoke all on public.growth_spend from anon;
revoke all on public.growth_snapshots from anon;
grant select, insert, update, delete on public.growth_spend to authenticated;
grant select, insert, update, delete on public.growth_snapshots to authenticated;
drop policy if exists admin_all on public.growth_spend;
create policy admin_all on public.growth_spend for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists admin_all on public.growth_snapshots;
create policy admin_all on public.growth_snapshots for all to authenticated using (public.is_admin()) with check (public.is_admin());

commit;
