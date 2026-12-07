begin;

-- Records: members can upload old receipts and tax papers, organized by tax year and folder.
alter table public.documents add column if not exists tax_year int;
alter table public.documents add column if not exists folder text;
alter table public.documents add column if not exists title text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'documents_tax_year_range') then
    alter table public.documents add constraint documents_tax_year_range check (tax_year is null or (tax_year between 1990 and 2100));
  end if;
end $$;
create index if not exists documents_member_year_idx on public.documents (member_phone, tax_year);

-- Tax payments: due -> paid (proof on file) -> verified by the member in their own IRS / state account.
create table if not exists public.tax_payments (
  id bigint generated always as identity primary key,
  member_phone text not null,
  title text not null,
  jurisdiction text not null default 'federal' check (jurisdiction in ('federal','state','local','other')),
  tax_year int check (tax_year is null or (tax_year between 1990 and 2100)),
  due_date date,
  amount_cents bigint,
  status text not null default 'due' check (status in ('due','paid','verified')),
  paid_on date,
  verified_on date,
  proof_document_id bigint,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists tax_payments_member_idx on public.tax_payments (member_phone, tax_year, due_date);

alter table public.tax_payments enable row level security;
revoke all on public.tax_payments from anon;
grant select, insert, update on public.tax_payments to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant select, insert, update, delete on public.tax_payments to service_role';
    execute 'grant usage, select on all sequences in schema public to service_role';
  end if;
end $$;
drop policy if exists admin_all on public.tax_payments;
create policy admin_all on public.tax_payments for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

commit;

notify pgrst, 'reload schema';
