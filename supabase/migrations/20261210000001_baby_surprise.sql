-- Surprise photos: ₹49 each, but only for a set the app picks. They sit in their own small ledger so
-- they can never be spent on a set the parent chooses.
create table if not exists public.baby_surprise_ledger (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  delta int not null,
  source text not null unique,
  created_at timestamptz not null default now()
);
create index if not exists baby_surprise_ledger_org on public.baby_surprise_ledger(organization_id);
alter table public.baby_surprise_ledger enable row level security;

alter table public.baby_shoots add column if not exists paid_with text not null default 'credits' check (paid_with in ('credits','surprise'));

create or replace function public.baby_surprise_balance(p_org uuid) returns int
language sql stable security definer set search_path = public as $$
  select greatest(0, coalesce(sum(delta), 0))::int from public.baby_surprise_ledger where organization_id = p_org;
$$;

create or replace function public.baby_surprise_add(p_org uuid, p_n int, p_source text) returns void
language sql security definer set search_path = public as $$
  insert into public.baby_surprise_ledger(organization_id, delta, source) values (p_org, p_n, p_source) on conflict (source) do nothing;
$$;

create or replace function public.baby_surprise_spend(p_org uuid, p_source text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtext('baby_surprise:' || p_org::text));
  if (select coalesce(sum(delta), 0) from public.baby_surprise_ledger where organization_id = p_org) < 1 then return false; end if;
  insert into public.baby_surprise_ledger(organization_id, delta, source) values (p_org, -1, p_source) on conflict (source) do nothing;
  return true;
end $$;

revoke all on function public.baby_surprise_balance(uuid), public.baby_surprise_add(uuid,int,text), public.baby_surprise_spend(uuid,text) from public, anon, authenticated;

insert into public.pricing_packs (code, version, name, credits, price_minor, currency, channel, badge, sort, active) values
  ('baby_surprise_1', 1, 'Surprise photo', 1, 4900, 'INR', 'baby', null, 10, true),
  ('baby_surprise_5', 1, '5 surprise photos', 5, 24500, 'INR', 'baby', null, 11, true)
on conflict (code, channel, version) do nothing;
