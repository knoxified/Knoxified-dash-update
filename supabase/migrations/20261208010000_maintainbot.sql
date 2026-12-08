-- MaintainBot: property maintenance requests as a system automation (reuses the existing 'maintainbot' catalog row).

insert into public.automation_catalog (key, name, description, credit_cost, slot_required, is_active, trial_eligible)
values ('maintainbot', 'MaintainBot', 'Takes tenant maintenance requests, triages urgency and notifies the owner or the right vendor.', 1, 0, true, false)
on conflict (key) do update set credit_cost = 1, is_active = true;

create table if not exists public.maintainbot_settings (
  user_id uuid primary key references public.users(id) on delete cascade,
  alert_phone text,
  alert_sms boolean not null default true,
  alert_email boolean not null default true,
  auto_dispatch boolean not null default true,
  notify_tenant boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists public.maintainbot_vendors (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  name text not null,
  trade text not null check (trade in ('plumbing','electrical','hvac','appliance','locksmith','pest','general')),
  phone text not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists maintainbot_vendors_user on public.maintainbot_vendors (user_id, trade) where active;

create table if not exists public.maintainbot_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  call_id text,
  property text,
  tenant_name text,
  phone text,
  issue text not null,
  trade text not null default 'general',
  urgency text not null default 'normal' check (urgency in ('low','normal','high','emergency')),
  access_ok boolean,
  status text not null default 'new' check (status in ('new','assigned','in_progress','done','cancelled')),
  vendor_id uuid references public.maintainbot_vendors(id) on delete set null,
  assigned_at timestamptz,
  source text not null default 'voice' check (source in ('voice','manual')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists maintainbot_one_per_call_issue
  on public.maintainbot_requests (user_id, call_id, lower(issue)) where call_id is not null;
create index if not exists maintainbot_requests_user_created on public.maintainbot_requests (user_id, created_at desc);

alter table public.maintainbot_settings enable row level security;
alter table public.maintainbot_vendors enable row level security;
alter table public.maintainbot_requests enable row level security;

drop policy if exists "maintainbot_settings select own" on public.maintainbot_settings;
create policy "maintainbot_settings select own" on public.maintainbot_settings for select to authenticated using (user_id = auth.uid());
drop policy if exists "maintainbot_vendors select own" on public.maintainbot_vendors;
create policy "maintainbot_vendors select own" on public.maintainbot_vendors for select to authenticated using (user_id = auth.uid());
drop policy if exists "maintainbot_requests select own" on public.maintainbot_requests;
create policy "maintainbot_requests select own" on public.maintainbot_requests for select to authenticated using (user_id = auth.uid());
