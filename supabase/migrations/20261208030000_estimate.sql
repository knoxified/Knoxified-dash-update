-- EstiMate: preliminary price estimates from the business's own price list (reuses the existing 'estimate' catalog row).

insert into public.automation_catalog (key, name, description, credit_cost, slot_required, is_active, trial_eligible)
values ('estimate', 'EstiMate', 'Instantly process project dimensions and job types to generate and send accurate preliminary estimates.', 1, 0, true, false)
on conflict (key) do update set credit_cost = 1, is_active = true;

create table if not exists public.estimate_settings (
  user_id uuid primary key references public.users(id) on delete cascade,
  text_customer boolean not null default true,
  disclaimer text,
  alert_phone text,
  alert_sms boolean not null default true,
  alert_email boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists public.estimate_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  job_type text not null,
  pricing text not null default 'per_unit' check (pricing in ('per_unit','flat')),
  unit_label text not null default 'sq ft',
  rate numeric not null check (rate >= 0),
  minimum numeric not null default 0 check (minimum >= 0),
  spread_pct numeric not null default 15 check (spread_pct >= 0 and spread_pct <= 50),
  materials jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);
create unique index if not exists estimate_rules_one_per_type on public.estimate_rules (user_id, lower(job_type));

create table if not exists public.estimates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  call_id text,
  public_token uuid not null default gen_random_uuid() unique,
  name text,
  phone text,
  email text,
  job_type text not null,
  dimensions numeric,
  materials text,
  notes text,
  low numeric,
  high numeric,
  currency text not null default 'USD',
  status text not null default 'estimated' check (status in ('estimated','needs_quote','won','lost')),
  source text not null default 'voice' check (source in ('voice','manual')),
  texted_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists estimates_one_per_call_job on public.estimates (user_id, call_id, lower(job_type)) where call_id is not null;
create index if not exists estimates_user_created on public.estimates (user_id, created_at desc);

alter table public.estimate_settings enable row level security;
alter table public.estimate_rules enable row level security;
alter table public.estimates enable row level security;
drop policy if exists "estimate_settings select own" on public.estimate_settings;
create policy "estimate_settings select own" on public.estimate_settings for select to authenticated using (user_id = auth.uid());
drop policy if exists "estimate_rules select own" on public.estimate_rules;
create policy "estimate_rules select own" on public.estimate_rules for select to authenticated using (user_id = auth.uid());
drop policy if exists "estimates select own" on public.estimates;
create policy "estimates select own" on public.estimates for select to authenticated using (user_id = auth.uid());
