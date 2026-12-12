-- In-call hooks: PulsePay promise-to-pay holds, TaskGen tasks created during a call.

create table if not exists public.pulsepay_holds (
  invoice_id uuid primary key references public.invoices(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  hold_until date not null,
  note text,
  created_at timestamptz not null default now()
);
alter table public.pulsepay_holds enable row level security;
drop policy if exists "pulsepay_holds select own" on public.pulsepay_holds;
create policy "pulsepay_holds select own" on public.pulsepay_holds for select to authenticated using (user_id = auth.uid());

alter table public.taskgen_tasks add column if not exists call_id text;
create unique index if not exists taskgen_tasks_one_per_call_title on public.taskgen_tasks (user_id, call_id, lower(title)) where call_id is not null;
