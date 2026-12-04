-- analytics_person_trail took ~2.4s on ~2.5k people, and under load it crossed PostgREST's 8s
-- statement_timeout: /insights reads of analytics_channel_funnel and analytics_trail_outcomes
-- failed with "canceling statement due to statement timeout" ~120 times in late November 2026.
--
-- Nearly all of it was analytics_source(), ~1ms per person. analytics_host_source() tests a
-- host against ~50 regexes, more than the 32 compiled regexes Postgres caches per backend, so
-- every call recompiles them -- and analytics_source() called it up to three times per row.
--
--   * analytics_source() calls analytics_host_source() once.
--   * analytics_person_trail resolves each distinct (utm_source, utm_medium, referrer_host)
--     once and joins the result back, instead of once per person. Production has ~45 distinct
--     inputs against ~2.5k people.
--
-- Same signatures, columns and results as 0022/0023. null and '' are treated alike by
-- analytics_source(), which is what lets the join key coalesce them.

create or replace function public.analytics_source(
  p_utm_source text,
  p_utm_medium text,
  p_referrer_host text,
  out name text,
  out kind text
)
language sql
immutable
parallel safe
set search_path = public
as $$
  with input as (
    select
      case when lower(coalesce(p_utm_medium, '')) = 'affiliate' then null else nullif(trim(p_utm_source), '') end as utm,
      lower(coalesce(p_utm_medium, '')) as medium,
      nullif(trim(p_referrer_host), '') as host
  )
  select
    case when i.utm is not null or i.host is not null then h.name else 'direct' end,
    case
      when i.utm is not null and i.medium ~ '^(cpc|ppc|paid|paid_?social|paid_?search|display|ads?)$' then 'paid'
      when i.utm is not null then case h.kind when 'referral' then 'campaign' else h.kind end
      when i.host is not null then h.kind
      else 'direct'
    end
  from input i
  left join lateral public.analytics_host_source(coalesce(i.utm, i.host)) h on true
$$;

create or replace view public.analytics_person_trail
with (security_invoker = on) as
with first_touch as (
  select distinct on (person_id) person_id, utm_source, utm_medium, referrer_host
  from (
    select
      e.utm_source, e.utm_medium, e.referrer_host, e.occurred_at,
      coalesce(iu.person_id, idv.person_id, ia.person_id) as person_id
    from public.analytics_events e
    left join public.analytics_identities iu  on iu.identifier  = 'user:'   || e.user_id::text
    left join public.analytics_identities idv on idv.identifier = 'device:' || e.device_id::text
    left join public.analytics_identities ia  on ia.identifier  = 'anon:'   || e.anon_id::text
    where (nullif(e.utm_source, '') is not null or nullif(e.referrer_host, '') is not null)
      and coalesce(e.props->>'ua_class', '') <> 'bot'
  ) e
  where person_id is not null
  order by person_id, occurred_at
), inputs as (
  select
    p.*,
    coalesce(case when ft.person_id is not null then ft.utm_source else p.first_utm_source end, '') as src_utm_source,
    coalesce(case when ft.person_id is not null then ft.utm_medium else p.first_utm_medium end, '') as src_utm_medium,
    coalesce(case when ft.person_id is not null then ft.referrer_host else p.first_referrer_host end, '') as src_referrer_host
  from public.analytics_persons p
  left join first_touch ft on ft.person_id = p.id
), sources as materialized (
  select d.src_utm_source, d.src_utm_medium, d.src_referrer_host, s.name, s.kind
  from (select distinct src_utm_source, src_utm_medium, src_referrer_host from inputs) d
  cross join lateral public.analytics_source(d.src_utm_source, d.src_utm_medium, d.src_referrer_host) s
), t as (
  select
    p.id as person_id,
    p.user_id,
    p.first_seen_at,
    case when s.kind = 'direct' and p.first_landing_path is null then 'no page view' else s.name end as source,
    case when s.kind = 'direct' and p.first_landing_path is null then 'none' else s.kind end as source_kind,
    p.first_landing_path as landing_path,
    bt.channel as blog,
    bt.first_slug as blog_first,
    bt.cta_slug as blog_cta,
    bt.first_at as blog_at,
    a.slug as affiliate,
    p.affiliate_at
  from inputs p
  join sources s
    on s.src_utm_source = p.src_utm_source
   and s.src_utm_medium = p.src_utm_medium
   and s.src_referrer_host = p.src_referrer_host
  left join public.affiliates a on a.id = p.affiliate_id
  left join public.analytics_blog_touch bt on bt.person_id = p.id
)
select
  t.*,
  -- Source first (it's how they arrived), then the blog and the affiliate in the order they
  -- happened.
  concat_ws(' → ',
    t.source,
    case when t.blog is not null and (t.affiliate is null or t.blog_at <= t.affiliate_at) then t.blog || ' (blog)' end,
    case when t.affiliate is not null then t.affiliate || ' (affiliate)' end,
    case when t.blog is not null and t.affiliate is not null and t.blog_at > t.affiliate_at then t.blog || ' (blog)' end
  ) as journey
from t;
