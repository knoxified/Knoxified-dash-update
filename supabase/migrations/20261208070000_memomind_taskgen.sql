-- MemoMind (call memos) and TaskGen (action items from calls). Both read the call transcripts the platform already stores.

insert into public.automation_catalog (key, name, description, credit_cost, slot_required, is_active, trial_eligible) values
 ('memomind', 'MemoMind', 'Turns each phone call into a short memo with a summary, decisions and action items, emailed to you.', 1, 0, true, false),
 ('taskgen',  'TaskGen',  'Pulls the action items out of your calls and keeps them in one task list so nothing is forgotten.', 1, 0, true, false)
on conflict (key) do update set credit_cost = 1, is_active = true;

create table if not exists public.call_insights (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  transcript_id uuid not null unique references public.call_transcripts(id) on delete cascade,
  call_id text,
  caller_number text,
  summary text not null default '',
  decisions jsonb not null default '[]'::jsonb,
  actions jsonb not null default '[]'::jsonb,
  sentiment text,
  urgency text,
  created_at timestamptz not null default now()
);
create index if not exists call_insights_user on public.call_insights (user_id, created_at desc);

create table if not exists public.taskgen_tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  insight_id uuid references public.call_insights(id) on delete set null,
  title text not null,
  assignee text,
  due_text text,
  status text not null default 'open' check (status in ('open','done')),
  source text not null default 'call' check (source in ('call','manual')),
  created_at timestamptz not null default now(),
  done_at timestamptz
);
create index if not exists taskgen_tasks_user on public.taskgen_tasks (user_id, status, created_at desc);

create table if not exists public.insight_settings (
  user_id uuid primary key references public.users(id) on delete cascade,
  email_memos boolean not null default true,
  email_tasks boolean not null default true,
  updated_at timestamptz not null default now()
);

alter table public.call_insights enable row level security;
alter table public.taskgen_tasks enable row level security;
alter table public.insight_settings enable row level security;
drop policy if exists "call_insights select own" on public.call_insights;
create policy "call_insights select own" on public.call_insights for select to authenticated using (user_id = auth.uid());
drop policy if exists "taskgen_tasks select own" on public.taskgen_tasks;
create policy "taskgen_tasks select own" on public.taskgen_tasks for select to authenticated using (user_id = auth.uid());
drop policy if exists "insight_settings select own" on public.insight_settings;
create policy "insight_settings select own" on public.insight_settings for select to authenticated using (user_id = auth.uid());
