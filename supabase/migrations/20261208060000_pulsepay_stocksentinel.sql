-- PulsePay (overdue invoice follow-up) and StockSentinel (stock sheet alerts + "is it in stock?" calls). Reuse the existing catalog rows.

insert into public.automation_catalog (key, name, description, credit_cost, slot_required, is_active, trial_eligible) values
 ('pulsepay',      'PulsePay',      'Follows up automatically on overdue invoices by text and email until they are paid.', 1, 0, true, false),
 ('stocksentinel', 'StockSentinel', 'Reads your stock sheet, alerts you when items run low or out, and tells callers whether an item is in stock.', 1, 0, true, false)
on conflict (key) do update set credit_cost = 1, is_active = true;

create table if not exists public.pulsepay_settings (
  user_id uuid primary key references public.users(id) on delete cascade,
  days int[] not null default '{1,7,14}',
  alert_phone text, alert_sms boolean not null default true, alert_email boolean not null default true,
  updated_at timestamptz not null default now()
);
create table if not exists public.pulsepay_reminders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  stage int not null,
  channel text not null default 'sms',
  sent_at timestamptz not null default now(),
  unique (invoice_id, stage)
);
create index if not exists pulsepay_reminders_user on public.pulsepay_reminders (user_id, sent_at desc);

create table if not exists public.stocksentinel_settings (
  user_id uuid primary key references public.users(id) on delete cascade,
  sheet_url text, sheet_synced_at timestamptz, sheet_error text,
  alert_phone text, alert_sms boolean not null default true, alert_email boolean not null default true,
  updated_at timestamptz not null default now()
);
create table if not exists public.stocksentinel_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  item_key text not null,
  item text not null,
  quantity numeric not null default 0,
  reorder_at numeric not null default 0,
  status text not null default 'ok' check (status in ('ok','low','out')),
  alerted_status text,
  alerted_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (user_id, item_key)
);

alter table public.pulsepay_settings enable row level security;
alter table public.pulsepay_reminders enable row level security;
alter table public.stocksentinel_settings enable row level security;
alter table public.stocksentinel_items enable row level security;
drop policy if exists "pulsepay_settings select own" on public.pulsepay_settings;
create policy "pulsepay_settings select own" on public.pulsepay_settings for select to authenticated using (user_id = auth.uid());
drop policy if exists "pulsepay_reminders select own" on public.pulsepay_reminders;
create policy "pulsepay_reminders select own" on public.pulsepay_reminders for select to authenticated using (user_id = auth.uid());
drop policy if exists "stocksentinel_settings select own" on public.stocksentinel_settings;
create policy "stocksentinel_settings select own" on public.stocksentinel_settings for select to authenticated using (user_id = auth.uid());
drop policy if exists "stocksentinel_items select own" on public.stocksentinel_items;
create policy "stocksentinel_items select own" on public.stocksentinel_items for select to authenticated using (user_id = auth.uid());
