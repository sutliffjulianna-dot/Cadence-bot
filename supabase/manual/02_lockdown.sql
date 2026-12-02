-- RUN BY HAND, and only AFTER all three are true:
--   1. The bot is deployed with SUPABASE_SERVICE_ROLE_KEY set in Railway.
--   2. You have confirmed the bot still works (text it, submit the web form).
--   3. 20261202000100_back_office.sql has been applied and your admin row exists (01_first_admin.sql).
--
-- Why: today the bot reads and writes members with the public "anon" key. Turning on row-level
-- security before it uses the server key would make the bot stop working. After this runs, the
-- anon key can no longer read or change member data at all; only the server key and admins can.

begin;
alter table public.members enable row level security;
revoke all on public.members from anon;
do $$
begin
  if to_regclass('public.documents') is not null then
    execute 'alter table public.documents enable row level security';
    execute 'revoke all on public.documents from anon';
  end if;
end $$;
commit;

-- To undo in an emergency:  alter table public.members disable row level security;
