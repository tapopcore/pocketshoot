-- Expecting parents who ask to be reminded after their baby arrives. Read only by the service role.
create table if not exists public.baby_leads (
  id uuid primary key default gen_random_uuid(),
  phone text not null,
  due_month date not null,
  source text not null default 'landing',
  consent boolean not null default false,
  reminded_at timestamptz,
  created_at timestamptz not null default now(),
  unique (phone, due_month)
);
alter table public.baby_leads enable row level security;
