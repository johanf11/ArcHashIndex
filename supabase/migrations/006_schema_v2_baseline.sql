-- =============================================================================
-- Migration: 006_schema_v2_baseline.sql
-- Purpose:
--   Locks in the 12-month v2.0 baseline schema on public.survey_snapshots:
--     - Volume & marketplace velocity (diffing raw_listings t vs t-1)
--     - True bid-ask / clearing split (available asks vs. actually rented rigs)
--     - Market structure & oligopoly concentration (top-5 owner share %)
--     - Spot vs. Hash Rental 24h volume comparison
--     - Schema / methodology version lock ('v2.0')
--   All existing columns, RLS policies, v_public_index_delayed, and public API
--   routes remain 100% intact.
-- =============================================================================

begin;

alter table public.survey_snapshots
  -- Volume & marketplace velocity (computed by diffing raw_listings t vs t-1)
  add column if not exists newly_rented_th numeric,
  add column if not exists newly_rented_rigs_count integer,
  add column if not exists released_th numeric,
  add column if not exists implied_vol_btc_24h numeric,
  add column if not exists implied_vol_usd_24h numeric,
  add column if not exists turnover_rate_pct numeric,

  -- True bid-ask / clearing split (available asks vs. actually rented rigs)
  add column if not exists rent_p50_available numeric,
  add column if not exists rent_p50_rented numeric,

  -- Market structure & oligopoly tracking
  add column if not exists owner_concentration_top5_pct numeric,

  -- Spot vs. Hash Rental volume comparison (from PyBLØCK / NonKYC when available)
  add column if not exists spot_vol_btc_24h numeric,
  add column if not exists spot_vol_usd_24h numeric,

  -- Schema / methodology version lock
  add column if not exists schema_version text default 'v2.0';

-- Append v2.0 columns strictly at end of service_role-only v_pro_index_live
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
  s.schema_version
from public.survey_snapshots s
left join public.daily_tickers dt
  on dt.chain_id = s.chain_id
 and dt.ticker_date = (s.snapshot_ts at time zone 'UTC')::date;

revoke all on public.v_pro_index_live from public, anon, authenticated;
grant select on public.v_pro_index_live to service_role;

commit;
