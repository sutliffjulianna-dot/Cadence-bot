-- Billing: the bot reads stripe_plans (through the API) to find the price to charge.
-- Safe to run more than once.
grant select on public.stripe_plans to service_role;
notify pgrst, 'reload schema';
