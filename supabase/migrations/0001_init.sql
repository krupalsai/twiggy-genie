-- Twiggy Genie schema. Run in Supabase SQL editor (or supabase db push).
-- Dataset ids (R001.., D0001..) are kept as text PKs: automated tests use them.

create extension if not exists pgcrypto;

create table public.restaurants (
  id text primary key,
  name text not null,
  city text not null,
  cuisine text not null,
  description text not null default '',
  lat double precision not null,
  lng double precision not null,
  rating numeric(2,1) not null,
  open_hours text not null default '',
  is_open boolean not null default true,
  price_band int not null check (price_band between 1 and 4)
);
create index restaurants_city_idx on public.restaurants (city);

create table public.dishes (
  id text primary key,
  restaurant_id text not null references public.restaurants(id) on delete cascade,
  name text not null,
  veg_type text not null check (veg_type in ('veg','egg','nonveg')),
  jain_friendly boolean not null default false,
  spice_level int not null check (spice_level between 0 and 5),
  allergens text[] not null default '{}',
  price int not null check (price >= 0),
  prep_minutes int not null,
  rating numeric(2,1) not null
);
create index dishes_restaurant_idx on public.dishes (restaurant_id);

-- Web users: id = Supabase Auth uid, auth_user_id = same. Eval users: random
-- id, auth_user_id null, is_eval true. One row per person either way.
create table public.profiles (
  id uuid primary key,
  auth_user_id uuid unique,
  email text,
  name text,
  address text,
  city text not null default 'Bengaluru',
  lat double precision,
  lng double precision,
  diet text not null default 'nonveg' check (diet in ('veg','nonveg','jain')),
  allergens text[] not null default '{}',
  budget_inr int,
  is_eval boolean not null default false,
  created_at timestamptz not null default now()
);

-- Only sha256 hashes of bearer tokens are stored.
create table public.api_tokens (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  token_hash text not null unique,
  label text not null default 'eval',
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.carts (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null unique references public.profiles(id) on delete cascade,
  restaurant_id text references public.restaurants(id),
  updated_at timestamptz not null default now()
);

create table public.cart_items (
  cart_id uuid not null references public.carts(id) on delete cascade,
  dish_id text not null references public.dishes(id),
  qty int not null check (qty between 1 and 50),
  primary key (cart_id, dish_id)
);

-- The confirmation gate: preview_order writes a row, place_order must
-- present its id while pending, unexpired, and matching the live cart.
create table public.order_previews (
  id uuid primary key,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  restaurant_id text not null references public.restaurants(id),
  items jsonb not null,
  subtotal_inr int not null,
  total_inr int not null,
  eta_minutes int not null,
  cart_hash text not null,
  status text not null default 'pending' check (status in ('pending','used','expired')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table public.orders (
  id uuid primary key,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  restaurant_id text not null references public.restaurants(id),
  preview_id uuid not null unique references public.order_previews(id),
  status text not null default 'PLACED'
    check (status in ('PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED','CANCELLED')),
  subtotal_inr int not null,
  total_inr int not null,
  eta_minutes int not null,
  placed_at timestamptz not null default now(),
  cancelled_at timestamptz
);
create index orders_profile_idx on public.orders (profile_id);

create table public.order_items (
  order_id uuid not null references public.orders(id) on delete cascade,
  dish_id text not null references public.dishes(id),
  name text not null,
  unit_price_inr int not null,
  qty int not null,
  primary key (order_id, dish_id)
);

-- Row Level Security: second wall behind the service layer.
-- Catalog is public-read. User data is own-rows-only for direct client
-- access (web profile id = auth uid). api_tokens: no client access at all.
-- Server code uses the service-role key and re-checks ownership itself.
alter table public.restaurants enable row level security;
alter table public.dishes enable row level security;
alter table public.profiles enable row level security;
alter table public.api_tokens enable row level security;
alter table public.carts enable row level security;
alter table public.cart_items enable row level security;
alter table public.order_previews enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;

create policy "catalog restaurants public read" on public.restaurants
  for select using (true);
create policy "catalog dishes public read" on public.dishes
  for select using (true);

create policy "own profile" on public.profiles
  for all using (id = auth.uid()) with check (id = auth.uid());
create policy "own cart" on public.carts
  for all using (profile_id = auth.uid()) with check (profile_id = auth.uid());
create policy "own cart items" on public.cart_items
  for all using (exists (select 1 from public.carts c
                          where c.id = cart_id and c.profile_id = auth.uid()))
  with check (exists (select 1 from public.carts c
                          where c.id = cart_id and c.profile_id = auth.uid()));
create policy "own previews" on public.order_previews
  for select using (profile_id = auth.uid());
create policy "own orders" on public.orders
  for select using (profile_id = auth.uid());
create policy "own order items" on public.order_items
  for select using (exists (select 1 from public.orders o
                              where o.id = order_id and o.profile_id = auth.uid()));
-- No policies on api_tokens: anon/authenticated clients can never read hashes.
