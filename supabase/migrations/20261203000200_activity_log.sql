-- FileFirm Back Office: activity history so retention and drop-off can be measured from the start.
-- members.last_active only holds the latest time, so it cannot show who stopped coming back or when.
-- This keeps one small row per inbound text (and each STOP / START). Additive and re-runnable.
begin;

create table if not exists public.member_activity (
  id    bigint generated always as identity primary key,
  phone text not null,
  at    timestamptz not null default now(),
  kind  text not null check (kind in ('inbound','opt_out','opt_in'))
);
create index if not exists member_activity_phone_at_idx on public.member_activity (phone, at);
create index if not exists member_activity_at_idx on public.member_activity (at);

alter table public.member_activity enable row level security;
revoke all on public.member_activity from anon;
grant select, insert on public.member_activity to authenticated;
grant select, insert on public.member_activity to service_role;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant usage, select on all sequences in schema public to service_role';
  end if;
end $$;
drop policy if exists admin_all on public.member_activity;
create policy admin_all on public.member_activity for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

commit;
