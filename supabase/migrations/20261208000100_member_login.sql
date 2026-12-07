begin;

-- One-time text codes for member login. Only the server (service role) can touch this table.
create table if not exists public.member_login_codes (
  id bigint generated always as identity primary key,
  phone text not null,
  code_hash text not null,
  expires_at timestamptz not null,
  attempts int not null default 0,
  used boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists member_login_codes_phone_idx on public.member_login_codes (phone, created_at desc);

alter table public.member_login_codes enable row level security;
revoke all on public.member_login_codes from anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant select, insert, update, delete on public.member_login_codes to service_role';
    execute 'grant usage, select on all sequences in schema public to service_role';
  end if;
end $$;

commit;
