-- =============================================================================
-- Migration: 009_hashprice_provenance.sql
-- Purpose:
--   1. Adds dedicated Hashprice external/realized revenue provenance columns to
--      public.survey_snapshots so Hashprice is decoupled from Network Yield.
--   2. Grants anon/authenticated column-level SELECT on these columns
--      (governed by the 30-minute delayed RLS policy on public.survey_snapshots).
--   3. Appends the 8 hashprice_* columns strictly at the end of
--      public.v_public_index_delayed and public.v_pro_index_live.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Add Hashprice provenance columns to public.survey_snapshots
-- -----------------------------------------------------------------------------
alter table public.survey_snapshots
  add column if not exists hashprice_sats_th_day numeric(16, 4),
  add column if not exists hashprice_usd_th_day numeric(16, 6),
  add column if not exists hashprice_source text,
  add column if not exists hashprice_source_type text,
  add column if not exists hashprice_methodology_tag text,
  add column if not exists hashprice_status text,
  add column if not exists hashprice_is_stale boolean not null default false,
  add column if not exists hashprice_observed_at timestamptz;

-- -----------------------------------------------------------------------------
-- 2. Extend column-level SELECT for anon / authenticated (delayed rows only)
-- -----------------------------------------------------------------------------
grant select (
  hashprice_sats_th_day,
  hashprice_usd_th_day,
  hashprice_source,
  hashprice_source_type,
  hashprice_methodology_tag,
  hashprice_status,
  hashprice_is_stale,
  hashprice_observed_at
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
  s.provider_count,
  s.total_listed_th,
  s.available_th,
  s.unique_owners_count,
  s.arb_spread_pct_eff_p50,
  -- Appended in migration 009
  s.hashprice_sats_th_day,
  s.hashprice_usd_th_day,
  s.hashprice_source,
  s.hashprice_source_type,
  s.hashprice_methodology_tag,
  s.hashprice_status,
  s.hashprice_is_stale,
  s.hashprice_observed_at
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
  s.provider_count,
  s.unique_owners_count,
  s.arb_spread_pct_eff_p50,
  -- Appended in migration 006 (v2.0 baseline)
  s.newly_rented_th,
  s.newly_rented_rigs_count,
  s.released_th,
  s.implied_vol_btc_24h,
  s.implied_vol_usd_24h,
  s.turnover_rate_pct,
  s.rent_p50_available,
  s.rent_p50_rented,
  s.owner_concentration_top5_pct,
  s.spot_vol_btc_24h,
  s.spot_vol_usd_24h,
  s.schema_version,
  -- Appended in migration 009
  s.hashprice_sats_th_day,
  s.hashprice_usd_th_day,
  s.hashprice_source,
  s.hashprice_source_type,
  s.hashprice_methodology_tag,
  s.hashprice_status,
  s.hashprice_is_stale,
  s.hashprice_observed_at
from public.survey_snapshots s
left join public.daily_tickers dt
  on dt.chain_id = s.chain_id
 and dt.ticker_date = (s.snapshot_ts at time zone 'UTC')::date;

revoke all on public.v_pro_index_live from public, anon, authenticated;
grant select on public.v_pro_index_live to service_role;

commit;
