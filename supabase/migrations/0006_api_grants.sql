-- 0006: explicitly grant the API roles only the table access protected by RLS.
grant usage on schema public to anon, authenticated, service_role;

-- Catalog is public-read; neither public API role may mutate seed data.
revoke insert, update, delete on public.restaurants, public.dishes
  from anon, authenticated;
grant select on public.restaurants, public.dishes to anon, authenticated;

-- Authenticated users read only their own rows via the existing RLS policies.
revoke all privileges on public.profiles, public.carts, public.cart_items,
  public.order_previews, public.orders, public.order_items
  from anon;
revoke insert, update, delete on public.profiles, public.carts,
  public.cart_items, public.order_previews, public.orders, public.order_items
  from anon, authenticated;
grant select on public.profiles, public.carts, public.cart_items,
  public.order_previews, public.orders, public.order_items to authenticated;
grant update (name, address, city, lat, lng, diet, allergens, budget_inr)
  on public.profiles to authenticated;

-- The server-side service key performs repository operations and seed upserts.
grant all privileges on public.restaurants, public.dishes, public.profiles,
  public.api_tokens, public.carts, public.cart_items, public.order_previews,
  public.orders, public.order_items to service_role;

revoke all on function public.save_cart_atomic(uuid, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.save_cart_atomic(uuid, text, jsonb)
  to service_role;

revoke all on function public.place_order_atomic(jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.place_order_atomic(jsonb, jsonb)
  to service_role;

revoke all on function public.transition_order_atomic(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.transition_order_atomic(uuid, uuid, text)
  to service_role;
