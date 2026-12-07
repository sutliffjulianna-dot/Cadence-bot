begin;

create table if not exists public.deadlines (
  id bigint generated always as identity primary key,
  member_phone text not null,
  title text not null,
  kind text not null default 'manual' check (kind in ('state','tax','document','bill','manual')),
  due_date date not null,
  amount_cents bigint,
  source_document_id bigint,
  link text,
  note text,
  status text not null default 'open' check (status in ('pending','open','done','dismissed')),
  reminders_sent jsonb not null default '{}'::jsonb,
  last_reminded_at timestamptz,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (member_phone, title, due_date)
);
create index if not exists deadlines_member_idx on public.deadlines (member_phone, status, due_date);
create index if not exists deadlines_due_idx on public.deadlines (due_date) where status = 'open';

alter table public.deadlines enable row level security;
revoke all on public.deadlines from anon;
grant select, insert, update on public.deadlines to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant select, insert, update, delete on public.deadlines to service_role';
    execute 'grant usage, select on all sequences in schema public to service_role';
  end if;
end $$;
drop policy if exists admin_all on public.deadlines;
create policy admin_all on public.deadlines for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

commit;
