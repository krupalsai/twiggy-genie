-- 0004: atomic order-state transitions and restaurant availability lock.
create or replace function public.place_order_atomic(p_order jsonb, p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_preview public.order_previews%rowtype;
  v_restaurant public.restaurants%rowtype;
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
  if (p_order->>'restaurant_id') is distinct from v_preview.restaurant_id then
    raise exception 'restaurant changed after preview';
  end if;
  select * into v_restaurant from public.restaurants
   where id = v_preview.restaurant_id for update;
  if not found then raise exception 'restaurant not found'; end if;
  if v_restaurant.is_open is distinct from true then raise exception 'restaurant closed'; end if;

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

-- Serialize tracking and cancellation using the order row as the lock.
create or replace function public.transition_order_atomic(p_order_id uuid, p_profile_id uuid, p_action text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders%rowtype;
  v_status text;
  v_elapsed_fraction numeric;
  v_items jsonb;
  v_changed boolean := false;
begin
  if p_action not in ('track', 'cancel') then raise exception 'invalid order transition'; end if;
  select * into v_order from public.orders
   where id = p_order_id and profile_id = p_profile_id for update;
  if not found then return null; end if;
  if v_order.status in ('CANCELLED', 'DELIVERED') then
    v_status := v_order.status;
  else
    v_elapsed_fraction := case when v_order.eta_minutes > 0
      then extract(epoch from (clock_timestamp() - v_order.placed_at)) / 60 / v_order.eta_minutes
      else 1 end;
    v_status := case
      when v_elapsed_fraction >= 1 then 'DELIVERED'
      when v_elapsed_fraction >= 0.6 then 'OUT_FOR_DELIVERY'
      when v_elapsed_fraction >= 0.15 then 'PREPARING'
      when v_elapsed_fraction >= 0.05 then 'ACCEPTED'
      else 'PLACED' end;
  end if;
  if p_action = 'cancel' and v_status in ('PLACED', 'ACCEPTED') then
    update public.orders set status = 'CANCELLED', cancelled_at = clock_timestamp()
     where id = v_order.id returning * into v_order;
    v_changed := true;
  elsif p_action = 'track' and v_status <> v_order.status then
    update public.orders set status = v_status where id = v_order.id returning * into v_order;
    v_changed := true;
  elsif p_action = 'cancel' and v_status not in ('CANCELLED', 'DELIVERED') and v_status <> v_order.status then
    update public.orders set status = v_status where id = v_order.id returning * into v_order;
    v_changed := true;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('dish_id', dish_id, 'name', name,
    'unit_price_inr', unit_price_inr, 'qty', qty) order by dish_id), '[]'::jsonb)
    into v_items from public.order_items where order_id = v_order.id;
  return jsonb_build_object('order', to_jsonb(v_order) || jsonb_build_object('items', v_items),
    'changed', v_changed);
end;
$$;
revoke all on function public.transition_order_atomic(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.transition_order_atomic(uuid, uuid, text) to service_role;
