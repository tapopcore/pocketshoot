-- Baby Shoot: more photos for the same price, one balance for everything, surprise packs retired.
-- Run together with the matching app version.
update public.pricing_packs set name = 'Single' where channel = 'baby' and code = 'baby_1' and active;
update public.pricing_packs set credits = 8, name = 'Family', badge = null where channel = 'baby' and code = 'baby_6' and active;
update public.pricing_packs set credits = 15, name = 'Album', badge = 'Most popular' where channel = 'baby' and code = 'baby_10' and active;
update public.pricing_packs set credits = 25, name = 'Grand', badge = 'Best value' where channel = 'baby' and code = 'baby_15' and active;
update public.pricing_packs set active = false where channel = 'baby' and code in ('baby_surprise_1', 'baby_surprise_5');
