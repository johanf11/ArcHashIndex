-- =============================================================================
-- Migration: 003_capacity_and_provider_count.sql
-- Purpose:
--   1. Adds provider_count (distinct active rental marketplace sources) to
--      public.survey_snapshots and backfills existing rows.
--   2. Grants anon/authenticated column-level SELECT on provider_count,
--      total_listed_th, and available_th (still governed by the 30-minute RLS
--      policy on public.survey_snapshots; Pro-only columns remain revoked).
--   3. Appends provider_count, total_listed_th, available_th to
--      public.v_public_index_delayed and provider_count to
--      public.v_pro_index_live without changing existing column order.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Add provider_count column & backfill existing rows
-- -----------------------------------------------------------------------------
alter table public.survey_snapshots
  add column if not exists provider_count integer not null default 0;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'survey_snapshots_provider_count_chk'
      and conrelid = 'public.survey_snapshots'::regclass
  ) then
    alter table public.survey_snapshots
      add constraint survey_snapshots_provider_count_chk
      check (provider_count >= 0);
  end if;
end $$;

-- Backfill from raw_listings where available, falling back to 1 for existing
-- populated snapshots whose raw_listings predate automated ingestion.
update public.survey_snapshots s
set provider_count = coalesce(
  (
    select count(distinct r.source)::integer
    from public.raw_listings r
    where r.chain_id = s.chain_id
      and r.snapshot_ts = s.snapshot_ts
      and r.is_outlier_filtered = false
  ),
  0
)
where s.provider_count = 0;

update public.survey_snapshots
set provider_count = 1
where provider_count = 0
  and active_rigs_count > 0;

-- -----------------------------------------------------------------------------
-- 2. Extend column-level SELECT for anon / authenticated (delayed rows only)
-- -----------------------------------------------------------------------------
grant select (
  provider_count,
  total_listed_th,
  available_th
) on table public.survey_snapshots to anon, authenticated;

-- -----------------------------------------------------------------------------
-- 3. Extend public.v_public_index_delayed (appending strictly at end)
-- -----------------------------------------------------------------------------
create or replace view public.v_public_index_delayed
with (security_invoker = true)
as
select
  s.tenant_id,
  s.chain_id,
  s.snapshot_ts,
  s.interval_granularity,
  s.native_unit,
  s.rent_p50_median,
  s.utilization_pct,
  s.network_yield_native,
  s.regime_signal,
  dt.ticker_date,
  dt.p50_close            as daily_p50_close,
  dt.p25_close            as daily_p25_close,
  dt.p75_close            as daily_p75_close,
  dt.dod_delta_pct        as daily_dod_delta_pct,
  dt.wow_delta_pct        as daily_wow_delta_pct,
  dt.ref_band_label       as daily_ref_band_label,
  mr.period_month         as teaser_period_month,
  mr.p25_median           as teaser_p25_median,
  mr.p50_median           as teaser_p50_median,
  mr.p75_median           as teaser_p75_median,
  mr.avg_utilization_pct  as teaser_avg_utilization_pct,
  coalesce(mr.is_public_teaser, false) as has_public_teaser,
  s.rent_p25,
  s.rent_all_in_eff_p50,
  s.active_rigs_count,
  s.max_bid_ceiling,
  s.arb_spread_pct_p50,
  s.btc_usd,
  s.xbt_usd,
  s.xbt_btc_spot,
  s.xbt_difficulty,
  s.xbt_block_reward,
  s.xbt_net_hash_ths,
  s.th_per_xbt_day,
  s.rent_usd_th_day_p50,
  s.breakeven_xbt_btc_p50,
  s.breakeven_xbt_usd_p50,
  -- Appended in migration 003
  s.provider_count,
  s.total_listed_th,
  s.available_th
from public.survey_snapshots s
left join public.daily_tickers dt
  on dt.chain_id = s.chain_id
 and dt.ticker_date = (s.snapshot_ts at time zone 'UTC')::date
left join public.monthly_rollups mr
  on mr.chain_id = s.chain_id
 and mr.period_type = 'monthly'
 and mr.period_month = (date_trunc('month', s.snapshot_ts at time zone 'UTC')::date - interval '1 month')::date
 and mr.is_public_teaser = true
where s.snapshot_ts <= now() - interval '30 minutes';

comment on view public.v_public_index_delayed is
  'Public delayed view (30m delay) exposing P50, P25, utilization, capacity, provider count, daily ticker band, telemetry/CSV fields, and past-month public teaser rollups.';

revoke all on public.v_public_index_delayed from public;
grant select on public.v_public_index_delayed to anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 4. Extend public.v_pro_index_live (appending strictly at end)
-- -----------------------------------------------------------------------------
create or replace view public.v_pro_index_live
with (security_invoker = true)
as
select
  s.id,
  s.tenant_id,
  s.chain_id,
  s.snapshot_ts,
  s.interval_granularity,
  s.native_unit,
  s.rent_p10,
  s.rent_p25,
  s.rent_p50_median,
  s.rent_p75,
  s.rent_p90,
  s.rent_mean_unweighted,
  s.rent_mean_cap_weighted,
  s.rent_all_in_eff_p50,
  s.total_listed_th,
  s.available_th,
  s.rented_th,
  s.active_rigs_count,
  s.utilization_pct,
  s.posted_hash_th,
  s.delivered_hash_th,
  s.avg_delivery_eff_pct,
  s.avg_rpi_score,
  s.stale_reject_pct,
  s.network_yield_native,
  s.raw_premium_pct_p50,
  s.arb_spread_pct_p50,
  s.max_bid_ceiling,
  s.regime_signal,
  dt.ticker_date,
  dt.ref_band_label       as daily_ref_band_label,
  dt.dod_delta_pct        as daily_dod_delta_pct,
  dt.wow_delta_pct        as daily_wow_delta_pct,
  s.created_at,
  s.updated_at,
  s.btc_usd,
  s.xbt_usd,
  s.xbt_btc_spot,
  s.xbt_difficulty,
  s.xbt_block_reward,
  s.xbt_net_hash_ths,
  s.th_per_xbt_day,
  s.rent_usd_th_day_p50,
  s.breakeven_xbt_btc_p50,
  s.breakeven_xbt_usd_p50,
  -- Appended in migration 003
  s.provider_count
from public.survey_snapshots s
left join public.daily_tickers dt
  on dt.chain_id = s.chain_id
 and dt.ticker_date = (s.snapshot_ts at time zone 'UTC')::date;

comment on view public.v_pro_index_live is
  'Real-time Pro benchmark view (P10–P90, bargain P25, delivered efficiency, live arb spread, telemetry, provider count). Restricted to service_role.';

revoke all on public.v_pro_index_live from public, anon, authenticated;
grant select on public.v_pro_index_live to service_role;

commit;
