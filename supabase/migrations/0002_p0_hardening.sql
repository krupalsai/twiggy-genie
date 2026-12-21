-- P0 hardening (REVIEW.md): atomic/idempotent place_order.
-- spice_level: dataset has 430 dishes at 0 although README says 1..5.
-- Preserve source values; 0001 already allows 0..5. Do not clamp/remap.
comment on column public.dishes.spice_level is
  'Dataset scale 0..5 (430 rows are 0, README says 1..5 — preserved as-is, unresolved)';

-- Atomically claim preview + insert order/items + clear cart.
-- Row lock on the preview serialises concurrent place_order calls with the
-- same confirmation_id: the loser sees status=used and gets the winner's
-- order back (idempotent retry), never a duplicate or a unique-violation 500.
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
    update public.order_previews set status = 'expired' where id = v_preview.id;
    raise exception 'preview expired';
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

  delete from public.cart_items
   where cart_id in (select id from public.carts
                      where profile_id = (p_order->>'profile_id')::uuid);
  update public.carts set restaurant_id = null, updated_at = now()
   where profile_id = (p_order->>'profile_id')::uuid;

  return jsonb_build_object(
    'created', true,
    'order', p_order || jsonb_build_object(
      'status', 'PLACED', 'cancelled_at', null, 'items', p_items));
end;
$$;

-- Server-only: service role calls it; clients must not.
revoke all on function public.place_order_atomic(jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.place_order_atomic(jsonb, jsonb)
  to service_role;

create index if not exists order_previews_profile_idx
  on public.order_previews (profile_id);
create index if not exists cart_items_dish_idx
  on public.cart_items (dish_id);
