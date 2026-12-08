-- LeaseSync: automatic lease-expiry outreach for property systems (reuses the existing 'leasesync' catalog row).

insert into public.automation_catalog (key, name, description, credit_cost, slot_required, is_active, trial_eligible)
values ('leasesync', 'LeaseSync', 'Automatically texts and emails tenants well before lease expiration to drive higher retention rates.', 1, 0, true, false)
on conflict (key) do update set credit_cost = 1, is_active = true;

create table if not exists public.leasesync_settings (
  user_id uuid primary key references public.users(id) on delete cascade,
  days int[] not null default '{90,60,30}',
  sms_body text,
  email_subject text,
  email_body text,
  alert_phone text,
  alert_sms boolean not null default true,
  alert_email boolean not null default true,
  sheet_url text,
  sheet_synced_at timestamptz,
  sheet_error text,
  updated_at timestamptz not null default now()
);

create table if not exists public.leasesync_leases (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  tenant_name text not null,
  source_key text,
  phone text,
  email text,
  unit text,
  lease_end date not null,
  status text not null default 'active' check (status in ('active','renewing','not_renewing','ended')),
  sent_stages int[] not null default '{}',
  last_sent_at timestamptz,
  reply text,
  replied_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists leasesync_leases_user_end on public.leasesync_leases (user_id, lease_end);
-- Same tenant and unit never appears twice, so re-pasting or re-syncing a sheet updates instead of duplicating.
create unique index if not exists leasesync_leases_source on public.leasesync_leases (user_id, source_key);

-- Lets the inbound SMS webhook know a reply belongs to a lease message.
alter table public.sms_messages add column if not exists lease_id uuid references public.leasesync_leases(id) on delete set null;

alter table public.leasesync_settings enable row level security;
alter table public.leasesync_leases enable row level security;
drop policy if exists "leasesync_settings select own" on public.leasesync_settings;
create policy "leasesync_settings select own" on public.leasesync_settings for select to authenticated using (user_id = auth.uid());
drop policy if exists "leasesync_leases select own" on public.leasesync_leases;
create policy "leasesync_leases select own" on public.leasesync_leases for select to authenticated using (user_id = auth.uid());

-- Safe to re-run: brings an earlier version of these tables up to date.
alter table public.leasesync_settings add column if not exists sheet_url text;
alter table public.leasesync_settings add column if not exists sheet_synced_at timestamptz;
alter table public.leasesync_settings add column if not exists sheet_error text;
alter table public.leasesync_leases add column if not exists source_key text;
create unique index if not exists leasesync_leases_source on public.leasesync_leases (user_id, source_key);
