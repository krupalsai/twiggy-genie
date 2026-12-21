-- 0005: harden public.profiles RLS and column privileges.
-- Replaces the broad FOR ALL policy from 0001 so authenticated clients can
-- never rewrite id, auth_user_id, is_eval, email, or created_at, or delete
-- their profile row. Server code uses service_role and keeps full access.

drop policy if exists "own profile" on public.profiles;
drop policy if exists "own profile read" on public.profiles;
drop policy if exists "own profile update" on public.profiles;

create policy "own profile read" on public.profiles
  for select using (id = auth.uid());

create policy "own profile update" on public.profiles
  for update using (id = auth.uid()) with check (id = auth.uid());

revoke insert, update, delete on public.profiles from anon, authenticated;
grant update (name, address, city, lat, lng, diet, allergens, budget_inr)
  on public.profiles to authenticated;
