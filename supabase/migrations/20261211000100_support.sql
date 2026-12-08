-- Support inbox: a member texts SUPPORT (or uses the dashboard) and the owner answers by text.
-- Safe to run more than once.
create table if not exists public.support_messages (
  id bigint generated always as identity primary key,
  member_phone text not null,
  direction text not null check (direction in ('in','out')),
  body text not null check (char_length(body) between 1 and 2000),
  channel text not null default 'sms' check (channel in ('sms','dashboard','backoffice')),
  handled boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists support_messages_member_idx on public.support_messages (member_phone, created_at desc);
create index if not exists support_messages_open_idx on public.support_messages (created_at) where direction = 'in' and not handled;

alter table public.support_messages enable row level security;
revoke all on public.support_messages from anon;
grant select, insert, update on public.support_messages to authenticated;
drop policy if exists admin_all on public.support_messages;
create policy admin_all on public.support_messages for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant select, insert, update, delete on public.support_messages to service_role';
    execute 'grant usage, select on all sequences in schema public to service_role';
  end if;
end $$;
grant usage, select on all sequences in schema public to authenticated;
notify pgrst, 'reload schema';
