-- 1. In Supabase: Authentication → Users → add yourself (email + password).
-- 2. Replace the email below with yours and run this in the SQL Editor.
insert into public.admins (user_id, email)
select id, email from auth.users where lower(email) = lower('YOU@EXAMPLE.COM')
on conflict (user_id) do nothing;

-- Check it worked (should return one row):
select * from public.admins;
