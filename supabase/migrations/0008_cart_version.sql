-- Compare the version read alongside cart_items while holding the cart lock.
-- Concurrent first writers serialize on the profile before the cart exists.
create or replace function public.save_cart_checked(
  p_profile_id uuid, p_restaurant_id text, p_items jsonb, p_expected timestamptz
) returns void language plpgsql security definer set search_path = public as $$
declare
  current_version timestamptz;
begin
  perform 1 from public.profiles where id = p_profile_id for update;
  if not found then raise exception 'profile missing'; end if;
  select updated_at into current_version from public.carts
    where profile_id = p_profile_id for update;
  if current_version is distinct from p_expected then
    raise exception 'cart changed after preview';
  end if;
  perform public.save_cart_atomic(p_profile_id, p_restaurant_id, p_items);
end;
$$;

revoke all on function public.save_cart_checked(uuid, text, jsonb, timestamptz) from public, anon, authenticated;
grant execute on function public.save_cart_checked(uuid, text, jsonb, timestamptz) to service_role;
