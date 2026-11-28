-- Real reviews from Baby Shoot parents. Only rows marked approved are shown on baby-shoot.com.
create table if not exists public.baby_reviews (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  city text,
  baby_age text,
  rating smallint not null check (rating between 1 and 5),
  body text not null check (char_length(body) between 10 and 600),
  photo_set text,
  source text not null default 'direct',
  approved boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.baby_reviews enable row level security;
create index if not exists baby_reviews_approved_idx on public.baby_reviews (approved, created_at desc);

-- One review per account, from the app. can_show records the parent's consent to show it publicly.
alter table public.baby_reviews add column if not exists organization_id uuid unique, add column if not exists can_show boolean not null default false;
alter table public.baby_reviews alter column name drop not null;
