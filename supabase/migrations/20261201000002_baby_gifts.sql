-- A Baby Shoot bought for someone else. The buyer pays; the photos land in the account of whoever claims the link.
create table public.baby_gifts (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  order_id uuid not null unique references public.orders(id) on delete restrict,
  buyer_org uuid not null references public.organizations(id) on delete cascade,
  buyer_user uuid,
  pack_code text not null,
  credits int not null check (credits > 0),
  from_name text not null,
  to_name text not null,
  message text,
  status text not null default 'pending' check (status in ('pending','ready','redeemed','void')),
  redeemed_org uuid references public.organizations(id) on delete set null,
  redeemed_user uuid,
  redeemed_at timestamptz,
  paid_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.baby_gifts(buyer_org, created_at desc);
alter table public.baby_gifts enable row level security;
