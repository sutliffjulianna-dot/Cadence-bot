-- Record exports: a log of every time a member saves their records (download or texted link),
-- and the one-time links themselves. Only a hash of each link is stored. Safe to run more than once.
create table if not exists public.record_exports (
  id uuid primary key default gen_random_uuid(),
  member_phone text not null,
  kind text not null check (kind in ('download','link')),
  scope jsonb not null default '{}'::jsonb,
  file_count int not null default 0,
  token_hash text unique,
  expires_at timestamptz,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists record_exports_member_idx on public.record_exports (member_phone, created_at desc);

alter table public.record_exports enable row level security;
revoke all on public.record_exports from anon;
grant select on public.record_exports to authenticated;
drop policy if exists admin_read on public.record_exports;
create policy admin_read on public.record_exports for select to authenticated using (public.is_admin());
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant select, insert, update, delete on public.record_exports to service_role';
  end if;
end $$;
notify pgrst, 'reload schema';
