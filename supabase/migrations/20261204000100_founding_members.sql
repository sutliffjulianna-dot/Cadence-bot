-- FileFirm Back Office: founding members (complimentary access you grant by hand). Additive and re-runnable.
-- plan_source says where a member's plan comes from: 'stripe' (follows their subscription) or 'comp' (granted by you).
begin;

alter table public.members add column if not exists plan_source text not null default 'stripe';
alter table public.members add column if not exists comp_until date;
alter table public.members add column if not exists comp_note text;
alter table public.members add column if not exists comp_granted_at timestamptz;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'members_plan_source_check') then
    alter table public.members add constraint members_plan_source_check check (plan_source in ('stripe','comp'));
  end if;
end $$;

-- Complimentary access with an end date drops back to the free plan once that date has passed.
create or replace function public.ff_expire_comps() returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  update public.members set plan = 'free', plan_source = 'stripe'
   where plan_source = 'comp' and comp_until is not null and comp_until < current_date;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.ff_expire_comps() from public, anon;
grant execute on function public.ff_expire_comps() to authenticated, service_role;

commit;
