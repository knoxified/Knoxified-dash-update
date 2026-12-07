-- ReminderBot (24h + 1h reminders) and RecallBot (win back lapsed clients), built into the dashboard.
-- Uses the existing public.reminders table (reminder_24h_sent_at, reminder_1h_sent_at, confirmation_status, ...).

create table if not exists public.reminderbot_settings (
  user_id uuid primary key references public.users(id) on delete cascade,
  auto_24h boolean not null default true,
  auto_1h boolean not null default true,
  channel_pref text not null default 'auto' check (channel_pref in ('auto','sms','email')),
  sms_24h_body text,
  sms_1h_body text,
  email_subject text,
  email_body text,
  recall_months integer not null default 6 check (recall_months between 1 and 24),
  recall_sms_body text,
  recall_email_subject text,
  recall_email_body text,
  updated_at timestamptz not null default now()
);

create table if not exists public.reminderbot_recalls (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  contact_key text not null,
  name text,
  phone text,
  email text,
  channel text,
  last_appointment_id text not null default '',
  status text not null default 'queued' check (status in ('queued','sent','failed')),
  sent_at timestamptz,
  created_at timestamptz not null default now()
);

-- One recall per client per last visit, so a client is never asked twice for the same gap.
create unique index if not exists reminderbot_recalls_one_per_visit
  on public.reminderbot_recalls (user_id, contact_key, last_appointment_id);
create index if not exists reminderbot_recalls_user_created
  on public.reminderbot_recalls (user_id, created_at desc);
create index if not exists reminders_user_start_idx
  on public.reminders (user_id, appointment_start);

alter table public.reminderbot_settings enable row level security;
alter table public.reminderbot_recalls enable row level security;

drop policy if exists "reminderbot_settings select own" on public.reminderbot_settings;
create policy "reminderbot_settings select own" on public.reminderbot_settings
  for select to authenticated using (user_id = auth.uid());

drop policy if exists "reminderbot_recalls select own" on public.reminderbot_recalls;
create policy "reminderbot_recalls select own" on public.reminderbot_recalls
  for select to authenticated using (user_id = auth.uid());
