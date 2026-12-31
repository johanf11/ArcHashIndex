ALTER TABLE public.survey_snapshots
  ADD COLUMN IF NOT EXISTS eff_breakeven_xbt_btc_p50 numeric
    GENERATED ALWAYS AS (
      (th_per_xbt_day * (rent_usd_th_day_p50 / NULLIF(btc_usd, 0)) * (1.03 / 0.75))
    ) STORED,
  ADD COLUMN IF NOT EXISTS eff_breakeven_xbt_usd_p50 numeric
    GENERATED ALWAYS AS (
      (th_per_xbt_day * (rent_usd_th_day_p50 / NULLIF(btc_usd, 0)) * (1.03 / 0.75)) * btc_usd
    ) STORED;

GRANT SELECT (eff_breakeven_xbt_btc_p50, eff_breakeven_xbt_usd_p50)
  ON public.survey_snapshots
  TO anon, authenticated;

CREATE OR REPLACE VIEW public.v_public_index_delayed
WITH (security_invoker = true) AS
SELECT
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
  dt.p50_close AS daily_p50_close,
  dt.p25_close AS daily_p25_close,
  dt.p75_close AS daily_p75_close,
  dt.dod_delta_pct AS daily_dod_delta_pct,
  dt.wow_delta_pct AS daily_wow_delta_pct,
  dt.ref_band_label AS daily_ref_band_label,
  mr.period_month AS teaser_period_month,
  mr.p25_median AS teaser_p25_median,
  mr.p50_median AS teaser_p50_median,
  mr.p75_median AS teaser_p75_median,
  mr.avg_utilization_pct AS teaser_avg_utilization_pct,
  COALESCE(mr.is_public_teaser, false) AS has_public_teaser,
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
  s.hashprice_sats_th_day,
  s.hashprice_usd_th_day,
  s.hashprice_source,
  s.hashprice_source_type,
  s.hashprice_methodology_tag,
  s.hashprice_status,
  s.hashprice_is_stale,
  s.hashprice_observed_at,
  s.eff_breakeven_xbt_btc_p50,
  s.eff_breakeven_xbt_usd_p50
FROM public.survey_snapshots s
LEFT JOIN public.daily_tickers dt
  ON dt.chain_id = s.chain_id
 AND dt.ticker_date = (s.snapshot_ts AT TIME ZONE 'UTC')::date
LEFT JOIN public.monthly_rollups mr
  ON mr.chain_id = s.chain_id
 AND mr.period_type = 'monthly'
 AND mr.period_month = (date_trunc('month', (s.snapshot_ts AT TIME ZONE 'UTC'))::date - INTERVAL '1 month')::date
 AND mr.is_public_teaser = true
WHERE s.snapshot_ts <= (now() - INTERVAL '30 minutes');
