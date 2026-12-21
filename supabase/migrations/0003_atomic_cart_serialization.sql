-- 0003: serialize cart mutations with order placement.
-- All production cart writes go through save_cart_atomic, which locks the
-- per-profile cart row for the full delete/insert transaction. place_order
-- takes the same lock and compares live items with the confirmed preview.

create or replace function public.save_cart_atomic(
  p_profile_id uuid,
  p_restaurant_id text,
  p_items jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cart_id uuid;
begin
  insert into public.carts (profile_id, restaurant_id, updated_at)
  values (p_profile_id, p_restaurant_id, now())
  on conflict (profile_id) do update
    set restaurant_id = excluded.restaurant_id,
        updated_at = excluded.updated_at
  returning id into v_cart_id;

  delete from public.cart_items where cart_id = v_cart_id;

  insert into public.cart_items (cart_id, dish_id, qty)
  select v_cart_id, i->>'dish_id', (i->>'qty')::int
    from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) as i;
end;
$$;

revoke all on function public.save_cart_atomic(uuid, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.save_cart_atomic(uuid, text, jsonb)
  to service_role;

create or replace function public.place_order_atomic(p_order jsonb, p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_preview public.order_previews%rowtype;
  v_existing public.orders%rowtype;
  v_items jsonb;
  v_cart_id uuid;
  v_cart_restaurant_id text;
  v_live_items jsonb;
  v_preview_items jsonb;
begin
  select * into v_preview
    from public.order_previews
   where id = (p_order->>'preview_id')::uuid
     for update;
  if not found then
    raise exception 'preview not found';
  end if;
  if v_preview.profile_id <> (p_order->>'profile_id')::uuid then
    raise exception 'preview belongs to another profile';
  end if;

  if v_preview.status = 'used' then
    select * into v_existing from public.orders where preview_id = v_preview.id;
    if found then
      select coalesce(jsonb_agg(jsonb_build_object(
               'dish_id', dish_id, 'name', name,
               'unit_price_inr', unit_price_inr, 'qty', qty)), '[]'::jsonb)
        into v_items from public.order_items where order_id = v_existing.id;
      return jsonb_build_object(
        'created', false,
        'order', to_jsonb(v_existing) || jsonb_build_object('items', v_items));
    end if;
    raise exception 'preview already used without an order';
  end if;
  if v_preview.status <> 'pending' then
    raise exception 'preview is %', v_preview.status;
  end if;
  if v_preview.expires_at < now() then
    raise exception 'preview expired';
  end if;

  -- Lock the cart parent first. save_cart_atomic takes the same lock before
  -- touching cart_items, so a cart edit either commits before this check or
  -- waits until the order transaction has committed.
  select id, restaurant_id into v_cart_id, v_cart_restaurant_id
    from public.carts
   where profile_id = (p_order->>'profile_id')::uuid
     for update;
  if not found then
    raise exception 'cart changed after preview';
  end if;

  perform 1 from public.cart_items
   where cart_id = v_cart_id
     for update;

  select coalesce(jsonb_agg(
           jsonb_build_object('dish_id', dish_id, 'qty', qty)
           order by dish_id), '[]'::jsonb)
    into v_live_items
    from public.cart_items
   where cart_id = v_cart_id;

  select coalesce(jsonb_agg(
           jsonb_build_object(
             'dish_id', item->>'dish_id',
             'qty', (item->>'qty')::int)
           order by item->>'dish_id'), '[]'::jsonb)
    into v_preview_items
    from jsonb_array_elements(v_preview.items) as item;

  if v_cart_restaurant_id is distinct from v_preview.restaurant_id
     or v_preview_items is distinct from v_live_items then
    raise exception 'cart changed after preview';
  end if;

  insert into public.orders
    (id, profile_id, restaurant_id, preview_id, status,
     subtotal_inr, total_inr, eta_minutes, placed_at)
  values
    ((p_order->>'id')::uuid, (p_order->>'profile_id')::uuid,
     p_order->>'restaurant_id', v_preview.id, 'PLACED',
     (p_order->>'subtotal_inr')::int, (p_order->>'total_inr')::int,
     (p_order->>'eta_minutes')::int, (p_order->>'placed_at')::timestamptz);

  insert into public.order_items (order_id, dish_id, name, unit_price_inr, qty)
  select (p_order->>'id')::uuid, i->>'dish_id', i->>'name',
         (i->>'unit_price_inr')::int, (i->>'qty')::int
    from jsonb_array_elements(p_items) as i;

  update public.order_previews set status = 'used' where id = v_preview.id;

  delete from public.cart_items where cart_id = v_cart_id;
  update public.carts set restaurant_id = null, updated_at = now()
   where id = v_cart_id;

  return jsonb_build_object(
    'created', true,
    'order', p_order || jsonb_build_object(
      'status', 'PLACED', 'cancelled_at', null, 'items', p_items));
end;
$$;

revoke all on function public.place_order_atomic(jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.place_order_atomic(jsonb, jsonb)
  to service_role;

-- Direct client writes would bypass the parent-row lock protocol. Clients
-- may read their cart, but all mutations must use the server-side service.
drop policy if exists "own cart" on public.carts;
drop policy if exists "own cart items" on public.cart_items;
drop policy if exists "own cart read" on public.carts;
drop policy if exists "own cart items read" on public.cart_items;
create policy "own cart read" on public.carts
  for select using (profile_id = auth.uid());
create policy "own cart items read" on public.cart_items
  for select using (exists (
    select 1 from public.carts c
     where c.id = cart_id and c.profile_id = auth.uid()
  ));
