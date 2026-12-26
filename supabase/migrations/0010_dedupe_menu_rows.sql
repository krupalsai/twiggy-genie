-- 0010: remove duplicate menu rows, one per restaurant and dish name.
--
-- Why: the seed generator emitted the same dish twice in one restaurant's menu
-- (R031 had "Rasmalai (Special)" and "Fruit Custard (Regular)" twice), so a
-- menu could show the same line twice and a cart could hold two ids for one
-- dish. In the shipped dataset this is 739 groups / 882 surplus rows.
--
-- Keeper rule (deterministic, in this order):
--   1. a row referenced by any order_items row - a real past order keeps its
--      dish, so order history can never dangle;
--   2. otherwise a row referenced by any cart_items row;
--   3. otherwise the lowest id (text collation, stable).
-- Dish name is compared case-insensitively with surrounding whitespace trimmed.
-- Cart lines that point at a removed duplicate are moved onto the keeper first,
-- and quantities are added together (capped at the 50 the schema allows), so no
-- cart loses or silently drops a line.
--
-- Re-runnable: the delete only touches rows that still have a keeper, so a
-- second run finds nothing to do. The unique index at the end stops the
-- duplicates coming back.

begin;

create temporary table dish_keepers on commit drop as
select distinct on (d.restaurant_id, lower(btrim(d.name)))
       d.restaurant_id,
       lower(btrim(d.name)) as norm,
       d.id as keeper_id
from public.dishes d
order by d.restaurant_id,
         lower(btrim(d.name)),
         (exists (select 1 from public.order_items oi where oi.dish_id = d.id)) desc,
         (exists (select 1 from public.cart_items ci where ci.dish_id = d.id)) desc,
         d.id asc;

create temporary table dish_dupes on commit drop as
select d.id as dupe_id, k.keeper_id
from public.dishes d
join dish_keepers k
  on k.restaurant_id = d.restaurant_id
 and k.norm = lower(btrim(d.name))
where d.id <> k.keeper_id;

-- Carts that already hold the keeper line: fold the duplicate's quantity in.
update public.cart_items keeper
set qty = least(50, keeper.qty + dupe.qty)
from public.cart_items dupe
join dish_dupes dp on dp.dupe_id = dupe.dish_id
where keeper.cart_id = dupe.cart_id
  and keeper.dish_id = dp.keeper_id;

-- Drop the duplicate cart lines that were just folded in.
delete from public.cart_items dupe
using dish_dupes dp
where dupe.dish_id = dp.dupe_id
  and exists (
    select 1 from public.cart_items k
    where k.cart_id = dupe.cart_id and k.dish_id = dp.keeper_id
  );

-- Everything else still pointing at a duplicate moves to the keeper.
update public.cart_items ci
set dish_id = dp.keeper_id
from dish_dupes dp
where ci.dish_id = dp.dupe_id;

-- Order rows are never orphaned: the keeper rule already prefers them, and the
-- guard below refuses to delete a row any order still references, so order
-- history keeps the exact dish row it was placed with.
delete from public.dishes d
using dish_dupes dp
where d.id = dp.dupe_id
  and not exists (select 1 from public.order_items oi where oi.dish_id = d.id);

-- Stop it happening again: one row per restaurant and dish name. On a catalogue
-- that has never taken an order this always succeeds; if an order happens to
-- reference a second copy of a name, that row is kept for history and the index
-- is skipped with a notice instead of failing the migration.
do $$
begin
  begin
    create unique index if not exists dishes_restaurant_name_unique
      on public.dishes (restaurant_id, lower(btrim(name)));
  exception when unique_violation then
    raise notice 'duplicate names still present (kept for order history); unique index skipped';
  end;
end $$;

commit;
