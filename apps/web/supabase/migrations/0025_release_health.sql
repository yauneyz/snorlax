-- Release health: one row per desktop app version, answering "did this release go well?"
--
-- * Adoption:     how many devices ran it, how many arrived by update vs fresh install.
-- * Reluctance:   how often the update prompt was answered "Later", by how many devices, and
--                 how many devices could not update to it (update_failed, by to_version).
-- * Churn:        uninstalls while on this version, and uninstalls within 7 days of updating
--                 to it (the "did this update spook people" number).
-- * Breakage:     error events and affected devices while on this version.
--
-- Version attribution: most events count toward the version that *sent* them (app_version).
-- Update lifecycle events sent by the old version (update_downloaded, update_prompt_answered,
-- update_failed) count toward the version they were trying to reach (props.to_version).
--
-- Caveats baked into the data, not this view:
-- * app_uninstalled carries app_version only from installers built after this migration;
--   older Windows uninstallers also fired on every auto-update (fixed in the same change), so
--   uninstall counts before 0.16 are overstated and unattributed.
-- * app_updated starts with the release that introduced it; the first one per device says
--   from_version 'unknown'.

create or replace view public.analytics_release_health
with (security_invoker = on) as
with ev as (
  select event, device_id, occurred_at, app_version, props
  from public.analytics_events_resolved
  where source = 'desktop'
    and device_id is not null
    and occurred_at > now() - interval '180 days'
), tagged as (
  select
    ev.*,
    case
      when event in ('update_downloaded', 'update_prompt_answered', 'update_failed')
        then props->>'to_version'
      else app_version
    end as version
  from ev
), first_update as (
  -- One row per device per version it updated to: the moment it first launched that version.
  select device_id, props->>'to_version' as version, min(occurred_at) as updated_at
  from ev
  where event = 'app_updated'
  group by 1, 2
), churn as (
  select u.version, count(distinct u.device_id) as uninstalled_within_7d_of_update
  from first_update u
  join ev x
    on x.device_id = u.device_id
   and x.event = 'app_uninstalled'
   and x.occurred_at >= u.updated_at
   and x.occurred_at < u.updated_at + interval '7 days'
  group by 1
)
select
  t.version,
  min(t.occurred_at) filter (where t.event not in ('update_downloaded', 'update_prompt_answered', 'update_failed')) as first_seen,
  count(distinct t.device_id) filter (where t.event not in ('update_downloaded', 'update_prompt_answered', 'update_failed')) as devices,
  count(distinct t.device_id) filter (where t.event = 'app_installed') as fresh_installs,
  count(distinct t.device_id) filter (where t.event = 'app_updated') as updated_devices,
  count(distinct t.device_id) filter (where t.event = 'update_downloaded') as downloaded_devices,
  count(*) filter (where t.event = 'update_prompt_answered' and t.props->>'choice' = 'install') as prompts_accepted,
  count(*) filter (where t.event = 'update_prompt_answered' and t.props->>'choice' = 'later') as prompts_deferred,
  count(distinct t.device_id) filter (where t.event = 'update_prompt_answered' and t.props->>'choice' = 'later') as deferring_devices,
  count(distinct t.device_id) filter (where t.event = 'update_failed') as update_failed_devices,
  count(distinct t.device_id) filter (where t.event = 'app_uninstalled') as uninstalls,
  coalesce(max(c.uninstalled_within_7d_of_update), 0) as uninstalled_within_7d_of_update,
  count(*) filter (where t.event in (
    'bootstrap_failed', 'service_install_failed', 'window_load_failed', 'main_process_error',
    'renderer_error', 'ipc_handler_error'
  )) as error_events,
  count(distinct t.device_id) filter (where t.event in (
    'bootstrap_failed', 'service_install_failed', 'window_load_failed', 'main_process_error',
    'renderer_error', 'ipc_handler_error'
  )) as error_devices,
  count(distinct t.device_id) filter (where t.event = 'service_disconnected') as disconnected_devices
from tagged t
left join churn c on c.version = t.version
where t.version is not null and t.version <> 'unknown'
group by t.version;

-- The internal/dogfooding audience: identical, over the complement view (see 0011).
create or replace view public.analytics_dev_release_health
with (security_invoker = on) as
with ev as (
  select event, device_id, occurred_at, app_version, props
  from public.analytics_dev_events_resolved
  where source = 'desktop'
    and device_id is not null
    and occurred_at > now() - interval '180 days'
), tagged as (
  select
    ev.*,
    case
      when event in ('update_downloaded', 'update_prompt_answered', 'update_failed')
        then props->>'to_version'
      else app_version
    end as version
  from ev
), first_update as (
  select device_id, props->>'to_version' as version, min(occurred_at) as updated_at
  from ev
  where event = 'app_updated'
  group by 1, 2
), churn as (
  select u.version, count(distinct u.device_id) as uninstalled_within_7d_of_update
  from first_update u
  join ev x
    on x.device_id = u.device_id
   and x.event = 'app_uninstalled'
   and x.occurred_at >= u.updated_at
   and x.occurred_at < u.updated_at + interval '7 days'
  group by 1
)
select
  t.version,
  min(t.occurred_at) filter (where t.event not in ('update_downloaded', 'update_prompt_answered', 'update_failed')) as first_seen,
  count(distinct t.device_id) filter (where t.event not in ('update_downloaded', 'update_prompt_answered', 'update_failed')) as devices,
  count(distinct t.device_id) filter (where t.event = 'app_installed') as fresh_installs,
  count(distinct t.device_id) filter (where t.event = 'app_updated') as updated_devices,
  count(distinct t.device_id) filter (where t.event = 'update_downloaded') as downloaded_devices,
  count(*) filter (where t.event = 'update_prompt_answered' and t.props->>'choice' = 'install') as prompts_accepted,
  count(*) filter (where t.event = 'update_prompt_answered' and t.props->>'choice' = 'later') as prompts_deferred,
  count(distinct t.device_id) filter (where t.event = 'update_prompt_answered' and t.props->>'choice' = 'later') as deferring_devices,
  count(distinct t.device_id) filter (where t.event = 'update_failed') as update_failed_devices,
  count(distinct t.device_id) filter (where t.event = 'app_uninstalled') as uninstalls,
  coalesce(max(c.uninstalled_within_7d_of_update), 0) as uninstalled_within_7d_of_update,
  count(*) filter (where t.event in (
    'bootstrap_failed', 'service_install_failed', 'window_load_failed', 'main_process_error',
    'renderer_error', 'ipc_handler_error'
  )) as error_events,
  count(distinct t.device_id) filter (where t.event in (
    'bootstrap_failed', 'service_install_failed', 'window_load_failed', 'main_process_error',
    'renderer_error', 'ipc_handler_error'
  )) as error_devices,
  count(distinct t.device_id) filter (where t.event = 'service_disconnected') as disconnected_devices
from tagged t
left join churn c on c.version = t.version
where t.version is not null and t.version <> 'unknown'
group by t.version;

revoke all on public.analytics_release_health from anon, authenticated;
revoke all on public.analytics_dev_release_health from anon, authenticated;
grant select on public.analytics_release_health to service_role;
grant select on public.analytics_dev_release_health to service_role;
