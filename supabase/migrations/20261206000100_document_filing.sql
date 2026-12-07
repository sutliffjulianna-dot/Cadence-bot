-- FileFirm: filing of photos members text in (mail, documents, receipts). Additive and re-runnable.
-- Photos live in a PRIVATE storage bucket; only the server (service role) can read them.
begin;

create table if not exists public.documents (
  id bigint generated always as identity primary key,
  member_phone text, media_url text, category text, status text,
  created_at timestamptz default now()
);

alter table public.documents add column if not exists media_type text;
alter table public.documents add column if not exists source text;
alter table public.documents add column if not exists storage_path text;
alter table public.documents add column if not exists file_size integer;
alter table public.documents add column if not exists doc_type text;
alter table public.documents add column if not exists vendor text;
alter table public.documents add column if not exists doc_date date;
alter table public.documents add column if not exists amount_cents bigint;
alter table public.documents add column if not exists due_date date;
alter table public.documents add column if not exists summary text;
alter table public.documents add column if not exists extracted jsonb;
alter table public.documents add column if not exists needs_review boolean not null default false;
alter table public.documents add column if not exists read_at timestamptz;
alter table public.documents add column if not exists read_error text;

create index if not exists documents_member_created_idx on public.documents (member_phone, created_at desc);

-- Same protection the lockdown gives the other tables: no anonymous access, admins via RLS, server via service role.
alter table public.documents enable row level security;
revoke all on public.documents from anon;

-- Private bucket for the photos themselves (skipped where Supabase Storage is not installed).
do $$ begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public) values ('documents', 'documents', false)
    on conflict (id) do update set public = false;
  end if;
end $$;

commit;
