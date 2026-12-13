-- Automation kinds and setup requirements.
--   kind:       'system' (the system's agent triggers it) or 'independent' (the owner runs it on their own)
--   requires:   must be true before the automation can go live (turning it on alone is blocked until then)
--   recommends: shown as a tip, never blocks
-- Each account's row records whether it is ready, so the voice agent only offers what actually works.

alter table public.automation_catalog add column if not exists kind text not null default 'system' check (kind in ('system','independent'));
alter table public.automation_catalog add column if not exists requires text[] not null default '{}';
alter table public.automation_catalog add column if not exists recommends text[] not null default '{}';
alter table public.user_automations add column if not exists setup_status text not null default 'ready' check (setup_status in ('ready','needs_setup'));
alter table public.user_automations add column if not exists setup_missing text[] not null default '{}';

-- Independent automations: the owner runs these themselves
update public.automation_catalog set kind = 'independent'
 where key in ('leadreach','lead_reach_search','mailcraft','mailcraft_sequence','followflow','email_sequence_send','omnipulse','sms_send');

-- Hard requirements
update public.automation_catalog set requires = '{calendar}'                where key in ('appointmate');
update public.automation_catalog set requires = '{calendar,messaging}'      where key in ('reminderbot','recallbot');
update public.automation_catalog set requires = '{messaging}'               where key in ('proofpulse','review_request','omnipulse','sms_send','pulsepay');
update public.automation_catalog set requires = '{messaging,leases}'        where key in ('leasesync');
update public.automation_catalog set requires = '{mailbox}'                 where key in ('followflow','email_sequence_send');

-- Tips only
update public.automation_catalog set recommends = '{owner_alerts}'          where key in ('casesync','maintainbot','claimbot','screensync','returnbot','estimate');
update public.automation_catalog set recommends = '{calendar}'              where key in ('statusync');
