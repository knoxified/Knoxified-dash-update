-- ClaimBot, ScreenSync, ReturnBot: phone intake automations sharing one table (reuse the existing catalog rows).

insert into public.automation_catalog (key, name, description, credit_cost, slot_required, is_active, trial_eligible) values
 ('claimbot',  'ClaimBot',  'Takes first notice of loss by phone: collects policy number, incident details and urgency, and alerts your claims team.', 1, 0, true, false),
 ('screensync','ScreenSync','Screens job applicants by phone against your role criteria and organizes them for recruiter review.', 1, 0, true, false),
 ('returnbot', 'ReturnBot', 'Takes return and exchange requests by phone, checks them against your return window and flags exceptions for your team.', 1, 0, true, false)
on conflict (key) do update set credit_cost = 1, is_active = true;

create table if not exists public.system_intakes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  automation_key text not null check (automation_key in ('claimbot','screensync','returnbot')),
  call_id text,
  name text, phone text, email text,
  fields jsonb not null default '{}'::jsonb,
  summary text not null,
  priority text not null default 'normal' check (priority in ('normal','high')),
  status text not null default 'new',
  source text not null default 'voice' check (source in ('voice','manual')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists system_intakes_one_per_call on public.system_intakes (user_id, automation_key, call_id) where call_id is not null;
create index if not exists system_intakes_user on public.system_intakes (user_id, automation_key, created_at desc);

create table if not exists public.system_intake_settings (
  user_id uuid not null references public.users(id) on delete cascade,
  automation_key text not null check (automation_key in ('claimbot','screensync','returnbot')),
  alert_phone text,
  alert_sms boolean not null default true,
  alert_email boolean not null default true,
  extra jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, automation_key)
);

alter table public.system_intakes enable row level security;
alter table public.system_intake_settings enable row level security;
drop policy if exists "system_intakes select own" on public.system_intakes;
create policy "system_intakes select own" on public.system_intakes for select to authenticated using (user_id = auth.uid());
drop policy if exists "system_intake_settings select own" on public.system_intake_settings;
create policy "system_intake_settings select own" on public.system_intake_settings for select to authenticated using (user_id = auth.uid());
