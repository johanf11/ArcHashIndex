-- =============================================================================
-- Migration: 001_arc_hash_index.sql
-- Source of Truth: ARC_HASH_INDEX_TRS.md (v1.0) — Section 6 (Database Schema)
-- Description:
--   Creates the multi-tenant, multi-chain siloed schema for the Arc Hash Index
--   (Phase 1), including:
--     - Core tables: raw_listings, survey_snapshots, daily_tickers,
--       monthly_rollups, pro_subscriptions
--     - Indexes (composite, partial, and multi-tenant)
--     - Row-Level Security (RLS) policies & least-privilege role grants
--     - SQL Views: v_public_index_delayed, v_pro_index_live (security_invoker)
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 0. Shared trigger helper for updated_at timestamps
-- -----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- 1. raw_listings — 15-min raw rig/order audit snapshots (Service-role only)
-- -----------------------------------------------------------------------------
create table if not exists public.raw_listings (
  id                  bigint generated always as identity primary key,
  tenant_id           uuid not null default '00000000-0000-0000-0000-000000000001',
  chain_id            text not null,
  snapshot_ts         timestamptz not null,
  source              text not null,
  rig_id              text not null,
  posted_hash_th      numeric not null,
  delivered_hash_th   numeric,
  ask_native_day      numeric not null,
  native_unit         text,
  status              text not null,
  rpi_score           numeric,
  is_outlier_filtered boolean not null default false,
  outlier_reason      text,
  raw_payload         jsonb,
  created_at          timestamptz not null default now(),

  constraint raw_listings_chain_id_chk
    check (chain_id ~ '^[a-z0-9_]+$'),
  constraint raw_listings_posted_hash_chk
    check (posted_hash_th >= 0),
  constraint raw_listings_delivered_hash_chk
    check (delivered_hash_th is null or delivered_hash_th >= 0),
  constraint raw_listings_ask_native_day_chk
    check (ask_native_day >= 0),
  constraint raw_listings_rpi_score_chk
    check (rpi_score is null or (rpi_score >= 0 and rpi_score <= 100)),
  constraint raw_listings_chain_ts_source_rig_unique
    unique (chain_id, snapshot_ts, source, rig_id)
);

comment on table public.raw_listings is
  'Private 15-minute raw marketplace rig/order audit snapshots per chain silo. Service-role access only.';

-- Indexes for raw_listings
create index if not exists idx_raw_listings_chain_ts_desc
  on public.raw_listings (chain_id, snapshot_ts desc);

create index if not exists idx_raw_listings_valid_cohort
  on public.raw_listings (chain_id, snapshot_ts desc, source)
  where is_outlier_filtered = false;

create index if not exists idx_raw_listings_tenant_chain
  on public.raw_listings (tenant_id, chain_id);

-- -----------------------------------------------------------------------------
-- 2. survey_snapshots — Aggregated 15-min/hourly survey rows (Section 4 metrics)
-- -----------------------------------------------------------------------------
create table if not exists public.survey_snapshots (
  id                      bigint generated always as identity primary key,
  tenant_id               uuid not null default '00000000-0000-0000-0000-000000000001',
  chain_id                text not null,
  snapshot_ts             timestamptz not null,
  interval_granularity    text not null default '15m',
  native_unit             text,

  -- Section 4A: Price & Distribution Benchmarks (Rental Cost)
  rent_p10                numeric,
  rent_p25                numeric,
  rent_p50_median         numeric not null,
  rent_p75                numeric,
  rent_p90                numeric,
  rent_mean_unweighted    numeric,
  rent_mean_cap_weighted  numeric,
  rent_all_in_eff_p50     numeric,

  -- Section 4B: Market Capacity, Supply & Utilization
  total_listed_th         numeric not null default 0,
  available_th            numeric not null default 0,
  rented_th               numeric not null default 0,
  active_rigs_count       integer not null default 0,
  utilization_pct         numeric,

  -- Section 4C: Posted vs. Delivered Hashrate (Quality Metrics)
  posted_hash_th          numeric,
  delivered_hash_th       numeric,
  avg_delivery_eff_pct    numeric,
  avg_rpi_score           numeric,
  stale_reject_pct        numeric,

  -- Section 4D: Network Yield, Spread & Regime Signals
  network_yield_native    numeric,
  raw_premium_pct_p50     numeric,
  arb_spread_pct_p50      numeric,
  max_bid_ceiling         numeric,
  regime_signal           text,

  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),

  constraint survey_snapshots_chain_id_chk
    check (chain_id ~ '^[a-z0-9_]+$'),
  constraint survey_snapshots_granularity_chk
    check (interval_granularity in ('15m', '1h')),
  constraint survey_snapshots_capacity_chk
    check (total_listed_th >= 0 and available_th >= 0 and rented_th >= 0 and active_rigs_count >= 0),
  constraint survey_snapshots_utilization_chk
    check (utilization_pct is null or (utilization_pct >= 0 and utilization_pct <= 100)),
  constraint survey_snapshots_hash_chk
    check (
      (posted_hash_th is null or posted_hash_th >= 0)
      and (delivered_hash_th is null or delivered_hash_th >= 0)
      and (avg_delivery_eff_pct is null or avg_delivery_eff_pct >= 0)
    ),
  constraint survey_snapshots_rpi_chk
    check (avg_rpi_score is null or (avg_rpi_score >= 0 and avg_rpi_score <= 100)),
  constraint survey_snapshots_stale_chk
    check (stale_reject_pct is null or (stale_reject_pct >= 0 and stale_reject_pct <= 100)),
  constraint survey_snapshots_regime_chk
    check (regime_signal is null or regime_signal in ('BUY_SPOT', 'NEUTRAL', 'RENT_HASH')),
  -- Section 8 idempotency key: ON CONFLICT (chain_id, snapshot_ts) DO UPDATE
  constraint survey_snapshots_chain_ts_unique
    unique (chain_id, snapshot_ts)
);

comment on table public.survey_snapshots is
  'Aggregated 15-minute/hourly benchmark survey rows per chain silo containing all TRS Section 4 metrics.';

create trigger trg_survey_snapshots_set_updated_at
  before update on public.survey_snapshots
  for each row
  execute function public.set_updated_at();

-- Indexes for survey_snapshots
create index if not exists idx_survey_snapshots_chain_ts_desc
  on public.survey_snapshots (chain_id, snapshot_ts desc);

create index if not exists idx_survey_snapshots_ts_desc
  on public.survey_snapshots (snapshot_ts desc);

create index if not exists idx_survey_snapshots_tenant_chain_ts
  on public.survey_snapshots (tenant_id, chain_id, snapshot_ts desc);

-- -----------------------------------------------------------------------------
-- 3. daily_tickers — 1-row-per-chain daily UTC rollup & regime band (Public read)
-- -----------------------------------------------------------------------------
create table if not exists public.daily_tickers (
  id                    bigint generated always as identity primary key,
  tenant_id             uuid not null default '00000000-0000-0000-0000-000000000001',
  chain_id              text not null,
  ticker_date           date not null,
  native_unit           text,
  p50_close             numeric not null,
  p25_close             numeric,
  p75_close             numeric,
  avg_utilization_pct   numeric,
  avg_delivery_eff_pct  numeric,
  dod_delta_pct         numeric,
  wow_delta_pct         numeric,
  rolling_30d_p25       numeric,
  rolling_30d_p50       numeric,
  rolling_30d_p75       numeric,
  network_yield_native  numeric,
  ref_band_label        text not null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),

  constraint daily_tickers_chain_id_chk
    check (chain_id ~ '^[a-z0-9_]+$'),
  constraint daily_tickers_utilization_chk
    check (avg_utilization_pct is null or (avg_utilization_pct >= 0 and avg_utilization_pct <= 100)),
  constraint daily_tickers_delivery_eff_chk
    check (avg_delivery_eff_pct is null or avg_delivery_eff_pct >= 0),
  constraint daily_tickers_ref_band_chk
    check (ref_band_label in ('LOW', 'FAIR', 'HIGH')),
  constraint daily_tickers_chain_date_unique
    unique (chain_id, ticker_date)
);

comment on table public.daily_tickers is
  'Daily UTC closing ticker per chain silo with 30-day reference band (LOW/FAIR/HIGH). Public read.';

create trigger trg_daily_tickers_set_updated_at
  before update on public.daily_tickers
  for each row
  execute function public.set_updated_at();

-- Indexes for daily_tickers
create index if not exists idx_daily_tickers_chain_date_desc
  on public.daily_tickers (chain_id, ticker_date desc);

create index if not exists idx_daily_tickers_tenant_chain_date
  on public.daily_tickers (tenant_id, chain_id, ticker_date desc);

-- -----------------------------------------------------------------------------
-- 4. monthly_rollups — Month-over-month & quarterly aggregates (Teaser RLS)
-- -----------------------------------------------------------------------------
create table if not exists public.monthly_rollups (
  id                    bigint generated always as identity primary key,
  tenant_id             uuid not null default '00000000-0000-0000-0000-000000000001',
  chain_id              text not null,
  period_month          date not null,
  period_type           text not null default 'monthly',
  native_unit           text,
  p25_median            numeric,
  p50_median            numeric not null,
  p75_median            numeric,
  avg_utilization_pct   numeric,
  avg_delivery_eff_pct  numeric,
  mom_delta_pct         numeric,
  is_public_teaser      boolean not null default false,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),

  constraint monthly_rollups_chain_id_chk
    check (chain_id ~ '^[a-z0-9_]+$'),
  constraint monthly_rollups_period_month_first_day_chk
    check (extract(day from period_month) = 1),
  constraint monthly_rollups_period_type_chk
    check (period_type in ('monthly', 'quarterly')),
  constraint monthly_rollups_utilization_chk
    check (avg_utilization_pct is null or (avg_utilization_pct >= 0 and avg_utilization_pct <= 100)),
  constraint monthly_rollups_delivery_eff_chk
    check (avg_delivery_eff_pct is null or avg_delivery_eff_pct >= 0),
  constraint monthly_rollups_chain_period_unique
    unique (chain_id, period_month, period_type)
);

comment on table public.monthly_rollups is
  'Month-over-month and quarterly pre-aggregated rollups per chain silo. Public read only where is_public_teaser = true.';

create trigger trg_monthly_rollups_set_updated_at
  before update on public.monthly_rollups
  for each row
  execute function public.set_updated_at();

-- Indexes for monthly_rollups
create index if not exists idx_monthly_rollups_chain_month_desc
  on public.monthly_rollups (chain_id, period_month desc);

create index if not exists idx_monthly_rollups_public_teasers
  on public.monthly_rollups (chain_id, period_month desc)
  where is_public_teaser = true;

create index if not exists idx_monthly_rollups_tenant_chain_month
  on public.monthly_rollups (tenant_id, chain_id, period_month desc);

-- -----------------------------------------------------------------------------
-- 5. pro_subscriptions — XBT wallet-gated Pro access (Backend verified only)
-- -----------------------------------------------------------------------------
create table if not exists public.pro_subscriptions (
  id            bigint generated always as identity primary key,
  tenant_id     uuid not null default '00000000-0000-0000-0000-000000000001',
  chain_id      text not null default 'all',
  xbt_address   text not null,
  tier          text not null default 'pro',
  expires_at    timestamptz not null,
  payment_txid  text not null,
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),

  constraint pro_subscriptions_chain_id_chk
    check (chain_id ~ '^[a-z0-9_]+$'),
  constraint pro_subscriptions_xbt_address_chk
    check (char_length(trim(xbt_address)) > 0),
  constraint pro_subscriptions_tier_chk
    check (tier in ('pro', 'institutional', 'enterprise')),
  constraint pro_subscriptions_payment_txid_chk
    check (char_length(trim(payment_txid)) > 0),
  constraint pro_subscriptions_payment_txid_unique
    unique (payment_txid)
);

comment on table public.pro_subscriptions is
  'XBT wallet-gated Pro subscription entitlements verified via backend API route (service_role only).';

create trigger trg_pro_subscriptions_set_updated_at
  before update on public.pro_subscriptions
  for each row
  execute function public.set_updated_at();

-- Indexes for pro_subscriptions
create index if not exists idx_pro_subscriptions_active_wallet
  on public.pro_subscriptions (xbt_address, expires_at desc)
  where is_active = true;

create index if not exists idx_pro_subscriptions_chain_id
  on public.pro_subscriptions (chain_id);

create index if not exists idx_pro_subscriptions_tenant_chain
  on public.pro_subscriptions (tenant_id, chain_id);

-- =============================================================================
-- 6. Row-Level Security (RLS) & Role Privileges
-- =============================================================================

-- Enable RLS on all core tables in public schema
alter table public.raw_listings      enable row level security;
alter table public.survey_snapshots  enable row level security;
alter table public.daily_tickers     enable row level security;
alter table public.monthly_rollups   enable row level security;
alter table public.pro_subscriptions enable row level security;

-- Revoke broad default privileges from client roles before granting least-privilege access
revoke all on table public.raw_listings      from public, anon, authenticated;
revoke all on table public.survey_snapshots  from public, anon, authenticated;
revoke all on table public.daily_tickers     from public, anon, authenticated;
revoke all on table public.monthly_rollups   from public, anon, authenticated;
revoke all on table public.pro_subscriptions from public, anon, authenticated;

-- 6.1 raw_listings: Service-role only (no anon/authenticated policies or grants)
grant all on table public.raw_listings to service_role;

-- 6.2 survey_snapshots:
--   - service_role: full read/write for collector upsert engine & Pro API route.
--   - anon/authenticated: column-restricted SELECT on public-safe columns only,
--     and RLS-restricted to snapshots delayed by >= 30 minutes (within 15–60 min spec).
--     This allows v_public_index_delayed (security_invoker = true) to run safely
--     without ever exposing live rows or Pro-only columns (P10, P25, P75, P90,
--     arb_spread_pct_p50, delivered efficiency) via direct PostgREST queries.
grant all on table public.survey_snapshots to service_role;

grant select (
  tenant_id,
  chain_id,
  snapshot_ts,
  interval_granularity,
  native_unit,
  rent_p50_median,
  utilization_pct,
  network_yield_native,
  regime_signal
) on table public.survey_snapshots to anon, authenticated;

create policy "Public delayed read access to survey_snapshots"
  on public.survey_snapshots
  for select
  to anon, authenticated
  using (snapshot_ts <= now() - interval '30 minutes');

-- 6.3 daily_tickers: Public read
grant all on table public.daily_tickers to service_role;
grant select on table public.daily_tickers to anon, authenticated;

create policy "Public read access to daily_tickers"
  on public.daily_tickers
  for select
  to anon, authenticated
  using (true);

-- 6.4 monthly_rollups: Public read where is_public_teaser = true
grant all on table public.monthly_rollups to service_role;
grant select on table public.monthly_rollups to anon, authenticated;

create policy "Public read access to teaser monthly_rollups"
  on public.monthly_rollups
  for select
  to anon, authenticated
  using (is_public_teaser = true);

-- 6.5 pro_subscriptions: Backend API route verification only (service_role)
grant all on table public.pro_subscriptions to service_role;

-- =============================================================================
-- 7. Required SQL Views (Postgres 15+ security_invoker = true)
-- =============================================================================

-- 7.1 v_public_index_delayed
--   Returns delayed (30 min; within TRS 15–60 min window) P50, utilization_pct,
--   daily_tickers context, and past-month is_public_teaser rollups.
--   Flat 1-row-per-timestamp shape suitable for /api/v1/{chain_id}/index.csv.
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
  coalesce(mr.is_public_teaser, false) as has_public_teaser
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
  'Public delayed view (30m delay) exposing P50, utilization, daily ticker band, and past-month public teaser rollups.';

revoke all on public.v_public_index_delayed from public;
grant select on public.v_public_index_delayed to anon, authenticated, service_role;

-- 7.2 v_pro_index_live
--   Returns real-time P10–P90, rent_p25 bargain rigs, delivered efficiency stats,
--   and live arb_spread_pct_p50. Strictly restricted to service_role (queried by
--   GET /api/v1/pro/{chain_id}/live after verifying xbt_address in pro_subscriptions).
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
  s.updated_at
from public.survey_snapshots s
left join public.daily_tickers dt
  on dt.chain_id = s.chain_id
 and dt.ticker_date = (s.snapshot_ts at time zone 'UTC')::date;

comment on view public.v_pro_index_live is
  'Real-time Pro benchmark view (P10–P90, bargain P25, delivered efficiency, live arb spread). Restricted to service_role for backend wallet-gated API.';

revoke all on public.v_pro_index_live from public, anon, authenticated;
grant select on public.v_pro_index_live to service_role;

commit;
