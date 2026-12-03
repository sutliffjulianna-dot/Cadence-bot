-- FileFirm Back Office: money dashboard. Additive and re-runnable. Touches no existing rows.
-- Manual income (ads, sponsors, partners, anything not paid through Stripe), admin-only like every Back Office table.
begin;

create table if not exists public.income_entries (
  id           uuid primary key default gen_random_uuid(),
  entry_date   date not null,
  amount_cents integer not null check (amount_cents > 0 and amount_cents <= 100000000),
  source_type  text not null check (source_type in ('ads','sponsor','partner','affiliate','services','other')),
  source_name  text,
  note         text,
  created_by   uuid,
  created_at   timestamptz not null default now()
);
create index if not exists income_entries_date_idx on public.income_entries (entry_date desc);

alter table public.income_entries enable row level security;
revoke all on public.income_entries from anon;
grant select, insert, update, delete on public.income_entries to authenticated;
drop policy if exists admin_all on public.income_entries;
create policy admin_all on public.income_entries for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

commit;
