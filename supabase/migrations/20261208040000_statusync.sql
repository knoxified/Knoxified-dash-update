-- StatuSync: live job/delivery status for callers and customers (reuses the existing 'statusync' catalog row).
-- 1 credit per customer text. Caller status lookups on the phone are free.

insert into public.automation_catalog (key, name, description, credit_cost, slot_required, is_active, trial_eligible)
values ('statusync', 'StatuSync', 'Keeps clients informed with automated on-the-way notifications and live ETAs.', 1, 0, true, false)
on conflict (key) do update set credit_cost = 1, is_active = true;

create table if not exists public.statusync_settings (
  user_id uuid primary key references public.users(id) on delete cascade,
  notify_customer boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists public.statusync_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  ref text,
  customer_name text,
  phone text,
  address text,
  note text,
  status text not null default 'scheduled' check (status in ('scheduled','dispatched','arriving','delivered','cancelled')),
  eta_at timestamptz,
  public_token uuid not null default gen_random_uuid() unique,
  last_texted_status text,
  last_texted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists statusync_jobs_user_phone on public.statusync_jobs (user_id, phone);
create index if not exists statusync_jobs_user_created on public.statusync_jobs (user_id, created_at desc);

alter table public.statusync_settings enable row level security;
alter table public.statusync_jobs enable row level security;
drop policy if exists "statusync_settings select own" on public.statusync_settings;
create policy "statusync_settings select own" on public.statusync_settings for select to authenticated using (user_id = auth.uid());
drop policy if exists "statusync_jobs select own" on public.statusync_jobs;
create policy "statusync_jobs select own" on public.statusync_jobs for select to authenticated using (user_id = auth.uid());
