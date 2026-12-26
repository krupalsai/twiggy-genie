-- 0009_dish_images.sql
-- Catalogue imagery: the database is the source of truth for card photos.
-- Additive only: two nullable columns. No change to commerce, guardrails,
-- MCP payloads, preview or the confirmation gate.
--
-- Paths point at files committed in public/food/. Credits for every file are
-- in public/food/CREDITS.md (Unsplash License). Generated from
-- src/lib/food-images.ts so the SQL and the app mapping cannot drift.

alter table dishes add column if not exists image_url text;
alter table restaurants add column if not exists image_url text;

-- Dishes: first matching family wins, in the same order as dishImage().
update dishes set image_url = case
  when name ILIKE '%gulab jamun%' then '/food/gulab-jamun.jpg'
  when name ILIKE '%rasmalai%' OR name ILIKE '%ras malai%' then '/food/rasmalai.jpg'
  when name ILIKE '%custard%' then '/food/fruit-custard.jpg'
  when name ILIKE '%brownie%' OR name ILIKE '%chocolate cake%' then '/food/brownie.jpg'
  when name ILIKE '%chikki%' then '/food/chikki.jpg'
  when name ILIKE '%biryani%' OR name ILIKE '%dum %' OR name ILIKE '%hyderabadi%' then '/food/biryani.jpg'
  when name ILIKE '%dosa%' OR name ILIKE '%rava %' OR name ILIKE '%mysore%' OR name ILIKE '%medu%' OR name ILIKE '%uttapam%' then '/food/dosa.jpg'
  when name ILIKE '%idli%' OR name ILIKE '%sambar%' then '/food/idli.jpg'
  when name ILIKE '%vada%' then '/food/vada.jpg'
  when name ILIKE '%upma%' OR name ILIKE '%pongal%' OR name ILIKE '%poha%' then '/food/upma.jpg'
  when name ILIKE '%thali%' OR name ILIKE '%meals%' then '/food/thali.jpg'
  when name ILIKE '%paneer%' then '/food/paneer.jpg'
  when name ILIKE '%chicken%' OR name ILIKE '%makhani%' OR name ILIKE '%rogan%' OR name ILIKE '%chettinad%' OR name ILIKE '%kadai%' OR name ILIKE '%korma%' OR name ILIKE '%tikka masala%' then '/food/chicken.jpg'
  when name ILIKE '%mutton%' OR name ILIKE '%lamb%' OR name ILIKE '%keema%' then '/food/mutton.jpg'
  when name ILIKE '%fish%' OR name ILIKE '%prawn%' OR name ILIKE '%crab%' OR name ILIKE '%coastal%' OR name ILIKE '%malabar%' then '/food/seafood.jpg'
  when name ILIKE '%egg%' then '/food/egg.jpg'
  when name ILIKE '%aloo%' OR name ILIKE '%chole%' OR name ILIKE '%bhaji%' OR name ILIKE '%dal%' OR name ILIKE '%sabzi%' OR name ILIKE '%kofta%' OR name ILIKE '%curry%' then '/food/vegcurry.jpg'
  when name ILIKE '%paratha%' OR name ILIKE '%naan%' OR name ILIKE '%roti%' OR name ILIKE '%bhature%' OR name ILIKE '%pav%' OR name ILIKE '%pao%' OR name ILIKE '%kathi%' OR name ILIKE '%roll%' then '/food/bread.jpg'
  when name ILIKE '%chaat%' OR name ILIKE '%bhel%' OR name ILIKE '%dabeli%' then '/food/chaat.jpg'
  when name ILIKE '%pani puri%' OR name ILIKE '%puri%' OR name ILIKE '%golgappa%' then '/food/panipuri.jpg'
  when name ILIKE '%fried rice%' OR name ILIKE '%jeera rice%' OR name ILIKE '%pulao%' OR name ILIKE '%rice bowl%' then '/food/friedrice.jpg'
  when name ILIKE '%rice%' then '/food/rice.jpg'
  when name ILIKE '%noodle%' OR name ILIKE '%hakka%' OR name ILIKE '%manchurian%' OR name ILIKE '%schezwan%' OR name ILIKE '%kung%' OR name ILIKE '%chilli%' then '/food/noodles.jpg'
  when name ILIKE '%gulab%' OR name ILIKE '%jamun%' OR name ILIKE '%rasmalai%' OR name ILIKE '%custard%' OR name ILIKE '%chikki%' OR name ILIKE '%halwa%' OR name ILIKE '%kheer%' OR name ILIKE '%sweet%' OR name ILIKE '%dessert%' then '/food/sweets.jpg'
  when name ILIKE '%chocolate%' OR name ILIKE '%brownie%' OR name ILIKE '%cake%' OR name ILIKE '%pastry%' OR name ILIKE '%cookie%' then '/food/bakery.jpg'
  when name ILIKE '%salad%' OR name ILIKE '%sprouts%' OR name ILIKE '%millet%' OR name ILIKE '%quinoa%' OR name ILIKE '%khichdi%' OR name ILIKE '%healthy%' OR name ILIKE '%fruit%' then '/food/salad.jpg'
  when name ILIKE '%tikka%' OR name ILIKE '%grilled%' OR name ILIKE '%kebab%' OR name ILIKE '%fry%' then '/food/grilled.jpg'
  else '/food/thali.jpg'
end
where image_url is null;

-- Restaurants: by name or cuisine.
update restaurants set image_url = case
  when name ~* 'biryani|hyderabadi' or cuisine ~* 'biryani|hyderabadi' then '/food/biryani.jpg'
  when name ~* 'south indian|udupi|andhra|kerala|tamil' or cuisine ~* 'south indian|udupi|andhra|kerala|tamil' then '/food/dosa.jpg'
  when name ~* 'dessert|sweet|bakery|mithai' or cuisine ~* 'dessert|sweet|bakery|mithai' then '/food/sweets.jpg'
  when name ~* 'street|chaat|snack' or cuisine ~* 'street|chaat|snack' then '/food/chaat.jpg'
  when name ~* 'chinese|noodle|indo-chinese' or cuisine ~* 'chinese|noodle|indo-chinese' then '/food/noodles.jpg'
  when name ~* 'mughlai|north indian|punjabi' or cuisine ~* 'mughlai|north indian|punjabi' then '/food/chicken.jpg'
  when name ~* 'coastal|seafood|goan' or cuisine ~* 'coastal|seafood|goan' then '/food/seafood.jpg'
  when name ~* 'healthy|salad|bowl' or cuisine ~* 'healthy|salad|bowl' then '/food/salad.jpg'
  else '/food/thali.jpg'
end
where image_url is null;

-- Coverage check: this must return 0 after the migration runs.
-- select count(*) from dishes where image_url is null;
