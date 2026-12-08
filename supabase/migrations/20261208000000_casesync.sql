-- CaseSync: legal intake as a system automation. The legal system links the existing 'casesync' catalog row,
-- so we reuse that row (no second row) and just set its price: 1 credit per in-scope intake.

insert into public.automation_catalog (key, name, description, credit_cost, slot_required, is_active, trial_eligible)
values ('casesync', 'CaseSync', 'Organizes new legal inquiries by your firm''s criteria before they reach attorneys, gathering initial case facts.', 1, 0, true, false)
on conflict (key) do update set credit_cost = 1, is_active = true;

create table if not exists public.casesync_settings (
  user_id uuid primary key references public.users(id) on delete cascade,
  accepted_areas text[] not null default '{}',
  decline_message text,
  alert_phone text,
  alert_sms boolean not null default true,
  alert_email boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists public.casesync_intakes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  call_id text,
  name text,
  phone text,
  email text,
  case_type text not null default 'Other',
  summary text not null,
  incident_date text,
  urgency text not null default 'normal' check (urgency in ('normal','high')),
  fit text not null default 'in_scope' check (fit in ('in_scope','out_of_scope')),
  status text not null default 'new' check (status in ('new','reviewed','accepted','declined')),
  source text not null default 'voice' check (source in ('voice','manual')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- A retry inside the same call can never create a second intake.
create unique index if not exists casesync_intakes_one_per_call
  on public.casesync_intakes (user_id, call_id) where call_id is not null;
create index if not exists casesync_intakes_user_created
  on public.casesync_intakes (user_id, created_at desc);

alter table public.casesync_settings enable row level security;
alter table public.casesync_intakes enable row level security;

drop policy if exists "casesync_settings select own" on public.casesync_settings;
create policy "casesync_settings select own" on public.casesync_settings
  for select to authenticated using (user_id = auth.uid());

drop policy if exists "casesync_intakes select own" on public.casesync_intakes;
create policy "casesync_intakes select own" on public.casesync_intakes
  for select to authenticated using (user_id = auth.uid());
