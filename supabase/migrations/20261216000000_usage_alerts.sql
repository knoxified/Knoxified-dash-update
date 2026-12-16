-- ============================================================
-- Usage alerts: 80% and 95% warnings for voice minutes + credits
-- Writes one row per (user, kind, threshold, billing period).
-- Never blocks billing: failures inside the check are swallowed.
-- ============================================================

-- 1) Month arithmetic identical to addMonthsUTC() in lib/billing-period.ts
create or replace function public.add_months_utc(anchor timestamptz, m int)
returns timestamptz
language plpgsql
immutable
as $$
declare
  a      timestamp := anchor at time zone 'UTC';
  first  timestamp := date_trunc('month', a) + make_interval(months => m);
  dim    int       := extract(day from (first + interval '1 month' - interval '1 day'))::int;
  d      int       := least(extract(day from a)::int, dim);
begin
  return (first + (d - 1) * interval '1 day' + a::time) at time zone 'UTC';
end;
$$;

-- 2) Start of the user's current monthly usage window (same rules as the
--    voice agent and dashboard: anchored to billing_period_start, else calendar month)
create or replace function public.usage_window_start(p_user_id uuid, p_now timestamptz default now())
returns timestamptz
language plpgsql
stable
as $$
declare
  anchor timestamptz;
  k int;
  n timestamp := p_now at time zone 'UTC';
  a timestamp;
begin
  select billing_period_start into anchor from public.users where id = p_user_id;
  if anchor is null or anchor > p_now then
    return date_trunc('month', n) at time zone 'UTC';
  end if;
  a := anchor at time zone 'UTC';
  k := (extract(year from n)::int - extract(year from a)::int) * 12
     + (extract(month from n)::int - extract(month from a)::int);
  while k > 0 and public.add_months_utc(anchor, k) > p_now loop k := k - 1; end loop;
  while public.add_months_utc(anchor, k + 1) <= p_now loop k := k + 1; end loop;
  return public.add_months_utc(anchor, k);
end;
$$;

-- 3) Alerts table
create table if not exists public.usage_alerts (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.users(id) on delete cascade,
  kind         text not null check (kind in ('voice_minutes', 'credits')),
  threshold    smallint not null check (threshold in (80, 95)),
  period_start timestamptz not null,
  used         numeric not null,
  limit_value  numeric not null,
  created_at   timestamptz not null default now(),
  emailed_at   timestamptz,
  unique (user_id, kind, threshold, period_start)
);

create index if not exists usage_alerts_unsent_idx
  on public.usage_alerts (created_at) where emailed_at is null;

alter table public.usage_alerts enable row level security;

drop policy if exists usage_alerts_select_own on public.usage_alerts;
create policy usage_alerts_select_own on public.usage_alerts
  for select using (auth.uid() = user_id);

-- 4) The check. Uses effective limits (plan + partner bonus), skips unlimited (0).
create or replace function public.check_usage_alerts(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_start timestamptz := public.usage_window_start(p_user_id);
  v_lim   record;
  v_flag80 boolean;
  v_flag95 boolean;
  v_used  numeric;
  v_limit numeric;
  v_kind  text;
  t       int;
begin
  select p.credit_warning_80_percent, p.credit_warning_95_percent
    into v_flag80, v_flag95
  from users u join plans p on p.id = u.plan_id
  where u.id = p_user_id;

  if not found then return; end if;

  select * into v_lim from public.get_effective_limits(p_user_id);

  foreach v_kind in array array['voice_minutes', 'credits'] loop
    if v_kind = 'voice_minutes' then
      v_limit := coalesce(v_lim.limit_voice_minutes, 0) * 60;  -- seconds
      select coalesce(sum(case when seconds_used > 0 then seconds_used else minutes_used * 60 end), 0)
        into v_used
      from public.voice_usage
      where user_id = p_user_id and created_at >= v_start;
    else
      v_limit := coalesce(v_lim.limit_credits, 0);
      select coalesce(sum(used_quantity), 0) into v_used
      from public.usage
      where user_id = p_user_id and feature_key = 'credits' and created_at >= v_start;
    end if;

    continue when v_limit <= 0;  -- 0 = unlimited

    foreach t in array array[80, 95] loop
      if v_used * 100 >= v_limit * t
         and (case t when 80 then coalesce(v_flag80, true) else coalesce(v_flag95, true) end) then
        insert into public.usage_alerts (user_id, kind, threshold, period_start, used, limit_value)
        values (
          p_user_id, v_kind, t, v_start,
          case when v_kind = 'voice_minutes' then round(v_used / 60.0, 1) else v_used end,
          case when v_kind = 'voice_minutes' then round(v_limit / 60.0, 1) else v_limit end
        )
        on conflict (user_id, kind, threshold, period_start) do nothing;
      end if;
    end loop;
  end loop;
end;
$$;

-- 5) Triggers. Wrapped so an alert problem can never block call billing.
create or replace function public.trg_voice_usage_alerts()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  begin
    perform public.check_usage_alerts(new.user_id);
  exception when others then
    raise warning 'usage alert check failed: %', sqlerrm;
  end;
  return new;
end;
$$;

drop trigger if exists voice_usage_alert_trigger on public.voice_usage;
create trigger voice_usage_alert_trigger
  after insert on public.voice_usage
  for each row execute function public.trg_voice_usage_alerts();

-- Replace the old credits trigger (it only RAISE NOTICE'd and summed all-time usage)
create or replace function public.check_credit_warnings()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  begin
    perform public.check_usage_alerts(new.user_id);
  exception when others then
    raise warning 'usage alert check failed: %', sqlerrm;
  end;
  return new;
end;
$$;

drop trigger if exists credit_warning_trigger on public.usage;
create trigger credit_warning_trigger
  after insert on public.usage
  for each row when (new.feature_key = 'credits')
  execute function public.check_credit_warnings();
